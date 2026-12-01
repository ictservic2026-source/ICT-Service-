-- 008_request_category.sql — หัวข้อที่ผู้แจ้งเลือกเอง + ให้ผู้แจ้งเห็นสถานะงาน
--
-- 1) tickets.job_category — หัวข้อที่ผู้แจ้งเลือกจากการ์ดในหน้าแจ้งงาน
--    ICO ยังระบุประเภทงานจริงได้ที่ ticket_services.job_category เหมือนเดิม
--    Dashboard ใช้ของ ICO ก่อน ถ้ายังไม่ระบุจึงใช้หัวข้อที่ผู้แจ้งเลือก
-- 2) get_public_ticket คืน work_status ด้วย — หน้าติดตามงานจะได้บอกผู้แจ้งว่า
--    "รออะไหล่ / รออนุมัติสั่งซื้อ" แทนที่จะบอกแค่ว่ากำลังดำเนินการ
--
-- รันซ้ำได้ (idempotent)

alter table public.tickets add column if not exists job_category text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tickets_job_category_chk') then
    alter table public.tickets add constraint tickets_job_category_chk
      check (job_category is null or job_category in
        ('Hardware', 'Computer', 'Accessary', 'Software', 'Network', 'Cross Dept.', 'Other'));
  end if;
end $$;

comment on column public.tickets.job_category is 'หัวข้อที่ผู้แจ้งเลือกตอนแจ้งงาน (ICO แก้ของจริงที่ ticket_services.job_category)';

-- ───────── get_public_ticket: เพิ่ม work_status ในก้อน service ─────────
create or replace function public.get_public_ticket(kind text, tok text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  t public.tickets;
begin
  if kind not in ('approve', 'survey', 'track') or tok is null or tok !~ '^[a-f0-9]{32,96}$' then
    return null;
  end if;
  select * into t from public.tickets
   where (kind = 'approve' and approve_token = tok)
      or (kind = 'survey'  and survey_token  = tok)
      or (kind = 'track'   and track_token   = tok);
  if not found then return null; end if;

  return jsonb_build_object(
    'ticket', public.ict_public_ticket(t, kind),
    'service', case when kind = 'approve' then null else (
      select jsonb_build_object('staff_name', s.staff_name, 'action_detail', s.action_detail,
                                'finish_date', s.finish_date, 'work_owner', s.work_owner,
                                'work_status', s.work_status)
        from public.ticket_services s where s.ticket_no = t.ticket_no) end,
    'logs', case when kind = 'track' then (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', l.id, 'ticket_no', l.ticket_no, 'step_name', l.step_name, 'status', l.status,
               'action_by', l.action_by, 'created_at', l.created_at, 'mentioned_role', null,
               'comment', case when l.step_name = 'WORK_STATUS' then null else l.comment end)
             order by l.created_at, l.id), '[]'::jsonb)
        from public.tickets_log l
       where l.ticket_no = t.ticket_no and l.status not in ('INTERNAL_NOTE', 'COMMENT')) else '[]'::jsonb end,
    'survey', (
      select jsonb_build_object('score_total', sv.score_total, 'created_at', sv.created_at)
        from public.ticket_survey sv where sv.ticket_no = t.ticket_no
       order by sv.created_at desc limit 1)
  );
end $$;

-- ───────── create_ticket: รับ job_category จากผู้แจ้ง ─────────
-- (ต่อยอดจากเวอร์ชันใน 004 ที่ยอมให้อีเมลหัวหน้างานซ้ำกับผู้แจ้งได้)
create or replace function public.create_ticket(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  email_re constant text := '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$';
  v_name   text := btrim(coalesce(p->>'requester_name', ''));
  v_dept   text := btrim(coalesce(p->>'department', ''));
  v_loc    text := btrim(coalesce(p->>'location', ''));
  v_issue  text := btrim(coalesce(p->>'issue_detail', ''));
  v_asset  text := nullif(btrim(coalesce(p->>'asset_id', '')), '');
  v_cat    text := nullif(btrim(coalesce(p->>'job_category', '')), '');
  v_remail text := lower(btrim(coalesce(p->>'requester_email', '')));
  v_memail text := lower(btrim(coalesce(p->>'manager_email', '')));
  v_req    date;
  v_imgs   text[];
  v_docs   text[];
  v_prefix text;
  v_seq    int;
  typed    public.tickets;
  t        public.tickets;
begin
  if v_name = '' or v_dept = '' or v_loc = '' or v_issue = '' or v_remail = '' or v_memail = '' or coalesce(p->>'required_date', '') = '' then
    raise exception 'กรุณากรอกข้อมูลที่จำเป็นให้ครบ' using errcode = '22023';
  end if;
  if length(v_name) > 120 or length(v_dept) > 60 or length(v_loc) > 160 or length(v_issue) > 500
     or length(coalesce(v_asset, '')) > 60 or length(v_remail) > 160 or length(v_memail) > 160 then
    raise exception 'ข้อมูลบางช่องยาวเกินกำหนด' using errcode = '22023';
  end if;
  if v_remail !~ email_re then raise exception 'รูปแบบอีเมลไม่ถูกต้อง' using errcode = '22023'; end if;
  if v_memail !~ email_re then raise exception 'รูปแบบอีเมลหัวหน้างานไม่ถูกต้อง' using errcode = '22023'; end if;
  -- (004) อนุญาตให้อีเมลหัวหน้างานซ้ำกับอีเมลผู้แจ้ง
  begin
    v_req := (p->>'required_date')::date;
  exception when others then
    raise exception 'วันที่ไม่ถูกต้อง' using errcode = '22023';
  end;

  -- ไฟล์แนบต้องเป็นไฟล์ที่อัปโหลดเข้า bucket ticket-files (ไม่รับลิงก์ภายนอก/javascript:/data:)
  select array_agg(x) into v_imgs from jsonb_array_elements_text(coalesce(p->'issue_img_url', '[]'::jsonb)) x;
  select array_agg(x) into v_docs from jsonb_array_elements_text(coalesce(p->'attachment_url', '[]'::jsonb)) x;
  if coalesce(array_length(v_imgs, 1), 0) > 10 or coalesce(array_length(v_docs, 1), 0) > 10 then
    raise exception 'แนบไฟล์ได้ไม่เกิน 10 ไฟล์ต่อประเภท' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(v_imgs, '{}') || coalesce(v_docs, '{}')) u
              where u !~ '^https://[^/]+/storage/v1/object/public/ticket-files/(images|attachments)/' or length(u) > 1000) then
    raise exception 'ลิงก์ไฟล์แนบไม่ถูกต้อง' using errcode = '22023';
  end if;

  -- แปลงค่าให้ตรงชนิดคอลัมน์จริง (issue_img_url/attachment_url อาจเป็น text[] หรือ jsonb, required_date อาจเป็น date หรือ text)
  typed := jsonb_populate_record(null::public.tickets, jsonb_build_object(
    'required_date', v_req, 'issue_img_url', to_jsonb(v_imgs), 'attachment_url', to_jsonb(v_docs)));

  perform pg_advisory_xact_lock(hashtext('public.tickets.ticket_no'));
  v_prefix := 'ICT-' || to_char(now() at time zone 'Asia/Bangkok', 'YYMM') || '-';
  select coalesce(max(substring(ticket_no from '^ICT-\d{4}-(\d+)$')::int), 0) + 1 into v_seq
    from public.tickets where ticket_no like v_prefix || '%';

  insert into public.tickets (
    ticket_no, request_date, required_date, requester_name, department, location, asset_id, issue_detail,
    requester_email, manager_email, issue_img_url, attachment_url, status, job_category
  ) values (
    v_prefix || v_seq, now(), typed.required_date, v_name, v_dept, v_loc, v_asset, v_issue,
    v_remail, v_memail, typed.issue_img_url, typed.attachment_url, 'OPEN', v_cat
  ) returning * into t;

  return public.ict_public_ticket(t, 'create');
end $$;

revoke all on function public.get_public_ticket(text, text) from public, anon, authenticated;
revoke all on function public.create_ticket(jsonb) from public, anon, authenticated;
grant execute on function public.get_public_ticket(text, text) to anon, authenticated;
grant execute on function public.create_ticket(jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

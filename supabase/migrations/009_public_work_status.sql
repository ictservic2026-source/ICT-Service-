-- 009_public_work_status.sql — หน้าติดตามงานของผู้แจ้งแสดง "สถานะงานล่าสุด" ครบ
--
-- เดิม (008) get_public_ticket คืนแค่รหัส work_status (เช่น WS_PO) ทำให้สถานะที่เพิ่มเองในตาราง
-- work_status_master (เช่น "รออนุมัติ PR") ไม่แสดงในหน้า /track เพราะหน้าเว็บหาชื่อไม่เจอในรายการสำรอง
-- ไฟล์นี้เพิ่มในก้อน service:
--   work_status_note  ข้อความที่เจ้าหน้าที่พิมพ์ตอนเปลี่ยนสถานะ (เช่น "รอ PO อะไหล่แบต") — ผู้แจ้งเห็นข้อความนี้
--   work_status_at    เวลาที่เปลี่ยนสถานะล่าสุด
--   work_status_info  ชื่อ ไอคอน สี และหมวดของสถานะ จาก work_status_master (ถ้ามีตาราง)
-- ไม่เปิดข้อมูลอื่นเพิ่ม (ค่าใช้จ่าย ความเห็นภายใน และบันทึกภายในยังซ่อนเหมือนเดิม)
-- รันซ้ำได้ (idempotent)

create or replace function public.get_public_ticket(kind text, tok text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  t  public.tickets;
  s  public.ticket_services;
  ws jsonb;
begin
  if kind not in ('approve', 'survey', 'track') or tok is null or tok !~ '^[a-f0-9]{32,96}$' then
    return null;
  end if;
  select * into t from public.tickets
   where (kind = 'approve' and approve_token = tok)
      or (kind = 'survey'  and survey_token  = tok)
      or (kind = 'track'   and track_token   = tok);
  if not found then return null; end if;

  select * into s from public.ticket_services where ticket_no = t.ticket_no;
  if s.work_status is not null and to_regclass('public.work_status_master') is not null then
    execute 'select jsonb_build_object(''code'', m->>''code'', ''name_th'', m->>''name_th'', ''icon'', m->>''icon'',
                                       ''color'', m->>''color'', ''category'', m->>''category'', ''category_th'', m->>''category_th'')
               from (select to_jsonb(x) m from public.work_status_master x where x.code = $1 limit 1) q'
      into ws using s.work_status;
  end if;

  return jsonb_build_object(
    'ticket', public.ict_public_ticket(t, kind),
    'service', case when kind = 'approve' or s.ticket_no is null then null else jsonb_build_object(
      'staff_name', s.staff_name, 'action_detail', s.action_detail, 'finish_date', s.finish_date,
      'work_owner', s.work_owner, 'work_status', s.work_status,
      'work_status_note', s.work_status_note, 'work_status_at', s.work_status_at,
      'work_status_info', ws) end,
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

revoke all on function public.get_public_ticket(text, text) from public, anon, authenticated;
grant execute on function public.get_public_ticket(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

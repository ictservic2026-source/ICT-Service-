-- ═══════════════════════════════════════════════════════════════════════════
-- 005_admin_role.sql — เพิ่มบทบาท ADMIN + ตรวจสิทธิ์แต่ละขั้นแบบ "ตรงบทบาท"
--
-- ก่อนหน้า (001) ตรวจแบบลำดับขั้น: ITM ทำแทน ITL/ICO ได้ และ ITL ทำแทน ICO ได้
-- (เช่น ITM ตีกลับในนามหัวหน้า ICO หรือ ITL กดปิดงานแทน ICO) → เปลี่ยนเป็น:
--   • เปลี่ยนสถานะได้เฉพาะบทบาทเจ้าของขั้นนั้น (ICO / ITL / ITM) หรือ ADMIN
--   • คอลัมน์ ico_* / itl_* / itm_* แก้ได้เฉพาะบทบาทนั้น หรือ ADMIN (กันปลอมชื่อ/ความเห็นผู้อนุมัติ)
--   • ตีกลับ / ยกเลิก ต้องมีเหตุผล · งาน Direct ITL ตีกลับไป ICO ไม่ได้ (ตรงกับ machine.ts)
-- ADMIN เห็นทุกหน้าและทำได้ทุกขั้น
--
-- ต้องรันหลัง 001 · รันซ้ำได้
-- ตั้งผู้ใช้เป็น Admin:  update public.profiles set role = 'ADMIN' where email = '...';
-- (ถ้าตาราง profiles มี check constraint จำกัดค่า role ไว้ ต้องเพิ่ม 'ADMIN' ใน constraint นั้นด้วย)
-- ═══════════════════════════════════════════════════════════════════════════

-- บทบาทของผู้ใช้ที่ล็อกอิน (null = ไม่ใช่เจ้าหน้าที่ / ถูกปิดใช้งาน)
create or replace function public.ict_staff_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select p.role from public.profiles p
   where p.id = auth.uid() and coalesce(p.is_active, true) and p.role in ('ICO', 'ITL', 'ITM', 'ADMIN')
$$;

-- ใช้กับ RLS (ict_is_staff) — ADMIN นับเป็นเจ้าหน้าที่
create or replace function public.ict_staff_rank() returns int
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select case p.role when 'ICO' then 1 when 'ITL' then 2 when 'ITM' then 3 when 'ADMIN' then 3 else 0 end
      from public.profiles p
     where p.id = auth.uid() and coalesce(p.is_active, true)
  ), 0)
$$;

revoke all on function public.ict_staff_role() from public, anon, authenticated;
revoke all on function public.ict_staff_rank() from public, anon, authenticated;
grant execute on function public.ict_staff_role() to authenticated;
grant execute on function public.ict_staff_rank() to authenticated;

-- คอลัมน์ที่ขึ้นต้นด้วย prefix เปลี่ยนค่าหรือไม่
create or replace function public.ict_cols_changed(n jsonb, o jsonb, prefix text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(bool_or(a.value is distinct from b.value), false)
    from jsonb_each(n) a join jsonb_each(o) b using (key)
   where left(a.key, length(prefix)) = prefix
$$;
revoke all on function public.ict_cols_changed(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.ict_cols_changed(jsonb, jsonb, text) to authenticated;  -- trigger รันในสิทธิ์ผู้ใช้

create or replace function public.ict_enforce_ticket_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  me    text;
  owner text;
  n     jsonb;
  o     jsonb;
begin
  -- RPC (security definer → current_user = เจ้าของฟังก์ชัน), service_role และ SQL editor ไม่ถูกจำกัด
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.ticket_no     is distinct from old.ticket_no
  or new.approve_token is distinct from old.approve_token
  or new.survey_token  is distinct from old.survey_token
  or new.track_token   is distinct from old.track_token then
    raise exception 'ไม่อนุญาตให้แก้เลขที่งานหรือ token' using errcode = '42501';
  end if;

  -- ผลอนุมัติของหัวหน้างานและคะแนนประเมิน เขียนได้เฉพาะผ่านลิงก์ (manager_decide / submit_survey)
  if new.mgr_status         is distinct from old.mgr_status
  or new.mgr_name           is distinct from old.mgr_name
  or new.mgr_comment        is distinct from old.mgr_comment
  or new.mgr_signature_url  is distinct from old.mgr_signature_url
  or new.mgr_approved_at    is distinct from old.mgr_approved_at
  or new.survey_score       is distinct from old.survey_score then
    raise exception 'ข้อมูลการอนุมัติของหัวหน้างานและคะแนนประเมินแก้ไขจากหน้าเจ้าหน้าที่ไม่ได้' using errcode = '42501';
  end if;

  me := public.ict_staff_role();
  if me is null then
    raise exception 'บัญชีนี้ไม่มีสิทธิ์แก้ไขงาน' using errcode = '42501';
  end if;

  -- ข้อมูลของแต่ละขั้น (ชื่อผู้ทำ ความเห็น ผลตัดสิน เวลา) แก้ได้เฉพาะบทบาทของขั้นนั้น
  n := to_jsonb(new);
  o := to_jsonb(old);
  if me <> 'ADMIN' then
    if me <> 'ICO' and public.ict_cols_changed(n, o, 'ico_') then
      raise exception 'ข้อมูลขั้นตอน ICO แก้ไขได้เฉพาะ ICO' using errcode = '42501';
    end if;
    if me <> 'ITL' and public.ict_cols_changed(n, o, 'itl_') then
      raise exception 'ข้อมูลการตรวจสอบของ ITL แก้ไขได้เฉพาะ ITL' using errcode = '42501';
    end if;
    if me <> 'ITM' and public.ict_cols_changed(n, o, 'itm_') then
      raise exception 'ข้อมูลการอนุมัติของ IT Manager แก้ไขได้เฉพาะ IT Manager' using errcode = '42501';
    end if;
  end if;

  if new.status is distinct from old.status then
    owner := case
      when old.status in ('OPEN', 'MGR_WAIT', 'ICO_WORK') and new.status in ('ICO_WORK', 'ITL_WAIT')            then 'ICO'
      when old.status = 'ICO_FINAL' and new.status = 'DONE'                                                     then 'ICO'
      when old.status = 'ITL_WAIT'  and new.status in ('ITM_WAIT', 'ICO_WORK')                                  then 'ITL'
      when old.status = 'ITM_WAIT'  and new.status in ('ICO_FINAL', 'CANCELLED', 'ITL_WAIT', 'ICO_WORK')        then 'ITM'
    end;
    if owner is null then
      raise exception 'ไม่อนุญาตให้เปลี่ยนสถานะจาก % เป็น %', old.status, new.status using errcode = '42501';
    end if;
    if me <> owner and me <> 'ADMIN' then
      raise exception 'สิทธิ์ของบัญชีนี้ไม่พอสำหรับการเปลี่ยนสถานะจาก % เป็น % (ขั้นนี้เป็นของ %)', old.status, new.status, owner using errcode = '42501';
    end if;

    -- ตีกลับ / ยกเลิก ต้องมีเหตุผล
    if old.status = 'ITL_WAIT' and new.status = 'ICO_WORK' and btrim(coalesce(new.itl_comment, '')) = '' then
      raise exception 'กรุณาระบุเหตุผลก่อนตีกลับ' using errcode = '22023';
    end if;
    if old.status = 'ITM_WAIT' and new.status in ('CANCELLED', 'ITL_WAIT', 'ICO_WORK') and btrim(coalesce(new.itm_comment, '')) = '' then
      raise exception 'กรุณาระบุเหตุผลก่อนตีกลับหรือยกเลิกงาน' using errcode = '22023';
    end if;
    -- งาน Direct ITL: ICO ไม่ได้ทำงานนี้ จึงตีกลับไป ICO ไม่ได้
    if old.status = 'ITM_WAIT' and new.status = 'ICO_WORK'
       and exists (select 1 from public.ticket_services s where s.ticket_no = new.ticket_no and s.work_owner = 'ITL') then
      raise exception 'งาน Direct ITL ต้องตีกลับให้ ITL เท่านั้น' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.ict_enforce_ticket_update() from public, anon, authenticated;
drop trigger if exists ict_enforce_ticket_update on public.tickets;
create trigger ict_enforce_ticket_update before update on public.tickets
  for each row execute function public.ict_enforce_ticket_update();

-- 014_ico_cancel_itl_takeover.sql — ให้กฎในฐานข้อมูลตรงกับปุ่มบนหน้าเว็บ
--
-- 005 ยังไม่รู้จัก 3 การทำงานที่เพิ่มในหน้าเว็บเดือน ธ.ค. 2026 กดแล้วจึงขึ้น "ไม่อนุญาตให้เปลี่ยนสถานะ…" หรือ "สิทธิ์ของบัญชีนี้ไม่พอ…"
--   1) ICO ยกเลิกงาน            แจ้งใหม่ / รอหัวหน้า / ICO กำลังทำ / อนุมัติแล้ว → ยกเลิก
--   2) ITL รับงานไปทำเองแทน ICO   เฉพาะงานที่ ICO ยังไม่ได้บันทึก
--   3) ITL ปิดงาน Direct ITL      หลัง IT Manager อนุมัติแล้วเท่านั้น
-- กฎอื่นคงเดิมทุกข้อ · ไม่แตะข้อมูลงาน · ต้องรันหลัง 005 · รันซ้ำได้

begin;

create or replace function public.ict_enforce_ticket_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  me    text;
  owner text;
  n     jsonb;
  o     jsonb;
  direct   boolean;  -- งาน Direct ITL (ticket_services.work_owner = 'ITL')
  takeover boolean;  -- ITL รับงานที่ ICO ยังไม่เริ่มไปทำเอง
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

  direct := exists (select 1 from public.ticket_services s where s.ticket_no = old.ticket_no and s.work_owner = 'ITL');
  -- เงื่อนไขเดียวกับ itlTakeOver ใน machine.ts: ICO ยังไม่ได้บันทึกงาน (ไม่มีแถวใน ticket_services)
  takeover := me = 'ITL' and old.status in ('OPEN', 'MGR_WAIT', 'ICO_WORK') and new.status = 'ITL_WAIT'
              and not exists (select 1 from public.ticket_services s where s.ticket_no = old.ticket_no);

  -- ข้อมูลของแต่ละขั้น (ชื่อผู้ทำ ความเห็น ผลตัดสิน เวลา) แก้ได้เฉพาะบทบาทของขั้นนั้น
  n := to_jsonb(new);
  o := to_jsonb(old);
  if me <> 'ADMIN' then
    -- รับงานแทน ICO: ลงได้แค่เวลาส่งต่อ (ico_submitted_at) ช่องอื่นของ ICO ยังแก้ไม่ได้
    if me <> 'ICO' and public.ict_cols_changed(
         case when takeover then n - 'ico_submitted_at' else n end, o, 'ico_') then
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
      when takeover                                                                                              then 'ITL'
      when old.status in ('OPEN', 'MGR_WAIT', 'ICO_WORK') and new.status in ('ICO_WORK', 'ITL_WAIT')            then 'ICO'
      when old.status in ('OPEN', 'MGR_WAIT', 'ICO_WORK', 'ICO_FINAL') and new.status = 'CANCELLED'             then 'ICO'
      when old.status = 'ICO_FINAL' and new.status = 'DONE' and direct and me = 'ITL'                           then 'ITL'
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

commit;

select '014 พร้อมใช้' as result;

-- ═══════════════════════════════════════════════════════════════════════════
-- status_map_2_apply.sql — แปลงสถานะจริง  (ขั้นที่ 2 — รันหลังตรวจผลจาก status_map_1_preview.sql แล้ว)
--
-- • สำรองค่าเดิมทุกแถวที่จะแก้ไว้ใน public.ict_status_backup ก่อน (ย้อนกลับได้ — คำสั่งอยู่ท้ายไฟล์)
-- • tickets.status → รหัสใหม่ ตาม ict_status_map  (ค่าที่ยังไม่รู้จักจะไม่ถูกแตะ)
-- • ถ้าค่าเดิมเป็นสถานะหน้างาน (เช่น "รออะไหล่") → ใส่ ticket_services.work_status ด้วย
--   งานที่ยังไม่มีแถว ticket_services จะสร้างให้ 1 แถว (work_owner = ICO) เพื่อให้สถานะหน้างานแสดงได้
-- • ผลอนุมัติหัวหน้าจากชีท "APPROVE" → "APPROVED" (ค่าที่ระบบใหม่ใช้)
-- • ticket_services.work_status ที่เป็นชื่อไทย (เช่น "กำลังซ่อม") → รหัส WS_* ตาม work_status_master
-- ทั้งหมดอยู่ใน transaction เดียว — ถ้าขั้นไหนผิด จะไม่มีอะไรถูกแก้เลย
-- ═══════════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.ict_status_backup (
  id bigserial primary key, backed_up_at timestamptz not null default now(),
  ticket_no text not null, old_status text, old_work_status text, had_service boolean
);
alter table public.ict_status_backup enable row level security;
revoke all on public.ict_status_backup from anon, authenticated;

create temp table _chg on commit drop as
select t.ticket_no, t.status as old_status, m.new_status, m.work_status as new_ws,
       s.work_status as old_ws, (s.ticket_no is not null) as had_service
  from public.tickets t
  join public.ict_status_map m on m.old_key = public.ict_norm(t.status)
  left join public.ticket_services s on s.ticket_no = t.ticket_no
 where t.status is distinct from m.new_status
    or (m.work_status is not null and s.work_status is distinct from m.work_status);

insert into public.ict_status_backup (ticket_no, old_status, old_work_status, had_service)
select ticket_no, old_status, old_ws, had_service from _chg;

update public.tickets t set status = c.new_status
  from _chg c where c.ticket_no = t.ticket_no and t.status is distinct from c.new_status;

update public.ticket_services s set work_status = c.new_ws, work_status_at = coalesce(s.work_status_at, now())
  from _chg c where c.ticket_no = s.ticket_no and c.new_ws is not null and c.had_service;

insert into public.ticket_services (ticket_no, work_owner, work_status, work_status_at)
select c.ticket_no, 'ICO', c.new_ws, now() from _chg c where c.new_ws is not null and not c.had_service;

-- ผลอนุมัติหัวหน้า: ชีทเดิมเขียน APPROVE / REJECT
create temp table _mgr on commit drop as
select ticket_no, mgr_status as old_mgr,
       case public.ict_norm(mgr_status) when 'approve' then 'APPROVED' when 'approved' then 'APPROVED'
                                        when 'reject' then 'REJECTED' when 'rejected' then 'REJECTED' end as new_mgr
  from public.tickets
 where mgr_status is not null and public.ict_norm(mgr_status) in ('approve','approved','reject','rejected')
   and mgr_status not in ('APPROVED','REJECTED');
alter table public.ict_status_backup add column if not exists old_mgr_status text;
insert into public.ict_status_backup (ticket_no, old_status, old_work_status, had_service, old_mgr_status)
select ticket_no, null, null, true, old_mgr from _mgr;
update public.tickets t set mgr_status = m.new_mgr from _mgr m where m.ticket_no = t.ticket_no;

-- ชื่อสถานะหน้างานภาษาไทย → รหัส WS_*
create temp table _ws on commit drop as
select s.ticket_no, s.work_status as old_ws, w.code as new_ws
  from public.ticket_services s
  join public.work_status_master w on public.ict_norm(w.name_th) = public.ict_norm(s.work_status)
 where s.work_status is distinct from w.code;
insert into public.ict_status_backup (ticket_no, old_status, old_work_status, had_service)
select ticket_no, null, old_ws, true from _ws;
update public.ticket_services s set work_status = w.new_ws from _ws w where w.ticket_no = s.ticket_no;

select (select count(*) from _chg where old_status is distinct from new_status) as "แก้สถานะงาน",
       (select count(*) from _chg where new_ws is not null)                     as "ใส่สถานะหน้างาน",
       (select count(*) from _chg where new_ws is not null and not had_service) as "สร้างแถวงานใหม่",
       (select count(*) from _ws)                                               as "ชื่อไทย→รหัส WS",
       (select count(*) from _mgr)                                              as "APPROVE→APPROVED",
       (select count(*) from public.tickets t
         where t.status not in ('OPEN','MGR_WAIT','ICO_WORK','ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE','REJECTED','CANCELLED')) as "ยังไม่รู้จัก";

commit;

-- ───── ย้อนกลับ (ถ้าจำเป็น) — คืนค่าของรอบล่าสุด:
-- begin;
-- with last as (select * from public.ict_status_backup where backed_up_at = (select max(backed_up_at) from public.ict_status_backup))
-- update public.tickets t set status = l.old_status from last l where l.ticket_no = t.ticket_no and l.old_status is not null;
-- with last as (select * from public.ict_status_backup where backed_up_at = (select max(backed_up_at) from public.ict_status_backup))
-- update public.ticket_services s set work_status = l.old_work_status from last l where l.ticket_no = s.ticket_no and l.had_service and l.old_mgr_status is null;
-- with last as (select * from public.ict_status_backup where backed_up_at = (select max(backed_up_at) from public.ict_status_backup))
-- update public.tickets t set mgr_status = l.old_mgr_status from last l where l.ticket_no = t.ticket_no and l.old_mgr_status is not null;
-- delete from public.ticket_services s using public.ict_status_backup l
--  where l.backed_up_at = (select max(backed_up_at) from public.ict_status_backup) and l.ticket_no = s.ticket_no and not l.had_service;
-- commit;

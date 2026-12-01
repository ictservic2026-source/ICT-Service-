-- ═══════════════════════════════════════════════════════════════════════════
-- status_map_1_preview.sql — แปลงสถานะจาก Google Sheet → สถานะของระบบใหม่  (ขั้นที่ 1: ดูก่อน)
--
-- ระบบใหม่แยกสถานะเป็น 2 ชั้น:
--   1) tickets.status            = งานอยู่ขั้นไหนของ workflow (OPEN → ICO_WORK → ITL_WAIT → ITM_WAIT → ICO_FINAL → DONE)
--   2) ticket_services.work_status = สถานะหน้างาน (WS_DIAG กำลังตรวจสอบ, WS_PART รออะไหล่, WS_DONE ซ่อมเสร็จ …)
-- ใน Sheet มักมีคอลัมน์ "สถานะ" ช่องเดียวที่ปนกันทั้งสองแบบ เช่น "รออะไหล่" = ขั้น ICO_WORK + สถานะหน้างาน WS_PART
--
-- ไฟล์นี้: สร้างตารางแปลงค่า public.ict_status_map (ไม่กระทบข้อมูลงาน แอปมองไม่เห็นตารางนี้)
--          แล้วแสดงว่าค่าสถานะแต่ละแบบที่มีอยู่ จะถูกแปลงเป็นอะไร
-- ถ้ามีค่าที่ขึ้น "❌ ยังไม่รู้จัก" → เพิ่มแถวในตาราง map (ตัวอย่างท้ายไฟล์) แล้วรันไฟล์นี้ซ้ำ
-- ทุกอย่างถูกต้องแล้ว → รัน status_map_2_apply.sql
-- รันซ้ำได้
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.ict_status_map (
  old_key     text primary key,          -- ค่าเดิม (ตัวพิมพ์เล็ก ตัดช่องว่างหัวท้าย ช่องว่างซ้อนเหลือ 1)
  new_status  text not null check (new_status in ('OPEN','MGR_WAIT','ICO_WORK','ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE','REJECTED','CANCELLED')),
  work_status text                        -- รหัส WS_* (ว่างได้)
);
alter table public.ict_status_map enable row level security;   -- ไม่มี policy = แอปอ่าน/เขียนไม่ได้
revoke all on public.ict_status_map from anon, authenticated;

create or replace function public.ict_norm(x text) returns text
language sql immutable as $$ select lower(regexp_replace(btrim(coalesce(x, '')), '\s+', ' ', 'g')) $$;
revoke all on function public.ict_norm(text) from public, anon, authenticated;

insert into public.ict_status_map (old_key, new_status, work_status) values
  -- รหัสของระบบใหม่เอง (กันตัวพิมพ์เล็ก/ช่องว่าง)
  ('open','OPEN',null), ('mgr_wait','MGR_WAIT',null), ('ico_work','ICO_WORK',null), ('itl_wait','ITL_WAIT',null),
  ('itm_wait','ITM_WAIT',null), ('ico_final','ICO_FINAL',null), ('done','DONE',null), ('rejected','REJECTED',null),
  ('cancelled','CANCELLED',null),
  -- ค่าจากคอลัมน์ "สถานะงาน" ของ Google Sheet เดิม (ICT-2607-1 เป็นต้นไป)
  ('waiting_ico','ICO_WORK',null),          -- หัวหน้าอนุมัติแล้ว รอ ICO ดำเนินการ
  ('waiting_itl','ITL_WAIT',null),
  ('waiting_it_mgr','ITM_WAIT',null),       -- รอ IT Manager อนุมัติ
  ('waiting_itm','ITM_WAIT',null),
  ('waiting_close_job','ICO_FINAL',null),   -- IT Manager อนุมัติแล้ว รอ ICO ปิดงาน
  ('รอดำเนินการ','OPEN',null),               -- ในชีท = ยังไม่มีผลอนุมัติหัวหน้า (ช่อง "สถานะ" ว่าง)
  -- ข้อความไทย/อังกฤษทั่วไป
  ('new','OPEN',null), ('คำขอใหม่','OPEN',null), ('แจ้งงาน','OPEN',null), ('รอหัวหน้า','OPEN',null),
  ('รอหัวหน้างานอนุมัติ','OPEN',null), ('รออนุมัติ','OPEN',null), ('pending','OPEN',null),
  ('in progress','ICO_WORK',null), ('กำลังดำเนินการ','ICO_WORK',null), ('ดำเนินการ','ICO_WORK',null),
  ('ico ดำเนินการ','ICO_WORK',null), ('ico กำลังดำเนินการ','ICO_WORK',null),
  ('รอ itl','ITL_WAIT',null), ('รอ itl ตรวจสอบ','ITL_WAIT',null), ('itl ตรวจ','ITL_WAIT',null),
  ('รอ itm','ITM_WAIT',null), ('รอ it mgr','ITM_WAIT',null), ('รอ it manager','ITM_WAIT',null), ('รอ it manager อนุมัติ','ITM_WAIT',null),
  ('รอปิดงาน','ICO_FINAL',null), ('รอ ico ปิดงาน','ICO_FINAL',null),
  ('closed','DONE',null), ('complete','DONE',null), ('completed','DONE',null), ('เสร็จ','DONE',null),
  ('เสร็จสิ้น','DONE',null), ('เสร็จแล้ว','DONE',null), ('ปิดงาน','DONE',null), ('ปิดงานแล้ว','DONE',null),
  ('reject','REJECTED',null), ('ไม่อนุมัติ','REJECTED',null), ('หัวหน้างานไม่อนุมัติ','REJECTED',null),
  ('cancel','CANCELLED',null), ('canceled','CANCELLED',null), ('ยกเลิก','CANCELLED','WS_CANCEL'), ('ยกเลิกงาน','CANCELLED','WS_CANCEL'),
  -- สถานะหน้างาน (เดิมอยู่ในช่องสถานะเดียวกัน) → งานยังอยู่ที่ ICO + บันทึกสถานะหน้างาน
  ('กำลังตรวจสอบ','ICO_WORK','WS_DIAG'), ('กำลังตรวจสอบอาการ','ICO_WORK','WS_DIAG'), ('ตรวจสอบ','ICO_WORK','WS_DIAG'),
  ('กำลังซ่อม','ICO_WORK','WS_REPAIR'), ('ซ่อม','ICO_WORK','WS_REPAIR'),
  ('กำลังทดสอบ','ICO_WORK','WS_TEST'),
  ('รอใบเสนอราคา','ICO_WORK','WS_QUOTE'), ('รอ quotation','ICO_WORK','WS_QUOTE'),
  ('รออนุมัติ po','ICO_WORK','WS_PO'), ('รอ po','ICO_WORK','WS_PO'),
  ('รออะไหล่','ICO_WORK','WS_PART'), ('รออะไหล่/เครื่อง','ICO_WORK','WS_PART'), ('รอของ','ICO_WORK','WS_PART'), ('รอเครื่อง','ICO_WORK','WS_PART'),
  ('รอผู้ใช้','ICO_WORK','WS_USER'), ('รอผู้ใช้ตอบกลับ','ICO_WORK','WS_USER'), ('รอผู้แจ้ง','ICO_WORK','WS_USER'),
  ('รอช่างนอก','ICO_WORK','WS_VENDOR'), ('รอผู้ขาย','ICO_WORK','WS_VENDOR'), ('รอผู้ขาย/ช่างนอก','ICO_WORK','WS_VENDOR'), ('ส่งซ่อม','ICO_WORK','WS_VENDOR'),
  ('พักงาน','ICO_WORK','WS_HOLD'), ('พักงานชั่วคราว','ICO_WORK','WS_HOLD'), ('on hold','ICO_WORK','WS_HOLD'), ('hold','ICO_WORK','WS_HOLD'),
  ('ซ่อมเสร็จ','DONE','WS_DONE'), ('แก้ไขเรียบร้อย','DONE','WS_DONE'), ('เรียบร้อย','DONE','WS_DONE'),
  ('เปลี่ยนเครื่อง','DONE','WS_REPLACE'), ('เปลี่ยนเครื่องใหม่','DONE','WS_REPLACE')
on conflict (old_key) do nothing;

-- ───── ผลการแปลง: ค่าสถานะที่มีอยู่จริงในใบงาน
select
  t.status                                              as "สถานะเดิม",
  count(*)                                              as "จำนวนงาน",
  coalesce(m.new_status, '❌ ยังไม่รู้จัก')               as "→ สถานะใหม่",
  coalesce(m.work_status, '')                           as "→ สถานะหน้างาน",
  case when m.old_key is null then 'เพิ่มใน ict_status_map'
       when t.status = m.new_status and m.work_status is null then 'ไม่เปลี่ยน'
       else 'จะแก้' end                                 as "ผล",
  left(string_agg(t.ticket_no, ', ' order by t.ticket_no), 120) as "ตัวอย่าง"
from public.tickets t
left join public.ict_status_map m on m.old_key = public.ict_norm(t.status)
group by t.status, m.old_key, m.new_status, m.work_status
order by (m.old_key is null) desc, count(*) desc;

-- ───── ถ้ามีค่าที่ยังไม่รู้จัก: แก้บรรทัดล่างแล้วรันเฉพาะบรรทัดนั้น (ใส่ค่าเดิมเป็นตัวพิมพ์เล็ก)
-- insert into public.ict_status_map values ('ค่าเดิมใน sheet', 'ICO_WORK', 'WS_PART') on conflict (old_key) do update set new_status = excluded.new_status, work_status = excluded.work_status;

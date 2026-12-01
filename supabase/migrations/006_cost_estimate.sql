-- ═══════════════════════════════════════════════════════════════════════════
-- 006_cost_estimate.sql — ค่าใช้จ่ายประมาณการ (แยกจากค่าใช้จ่ายจริง repair_cost)
-- ICO กรอกตอนส่งให้ ITL / IT Manager พิจารณา (เช่น 500–1,000 บาท) · กรอกตัวเลขเดียวได้ (ต่ำสุด = สูงสุด)
-- Dashboard / รายงานรวมยอดจาก repair_cost (ยอดจริง) เท่านั้น
-- ต้องรันก่อนใช้หน้าบันทึกงานเวอร์ชันนี้ · รันซ้ำได้
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.ticket_services
  add column if not exists cost_estimate_min numeric,
  add column if not exists cost_estimate_max numeric;

alter table public.ticket_services drop constraint if exists ticket_services_cost_estimate_chk;
alter table public.ticket_services add constraint ticket_services_cost_estimate_chk check (
      (cost_estimate_min is null or cost_estimate_min >= 0)
  and (cost_estimate_max is null or cost_estimate_max >= 0)
  and (cost_estimate_min is null or cost_estimate_max is null or cost_estimate_min <= cost_estimate_max)
);

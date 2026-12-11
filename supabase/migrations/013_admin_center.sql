-- 013_admin_center.sql — ศูนย์ดูแลระบบ (หน้า /admin)
--
-- notify_log   ประวัติการส่งเหตุการณ์จากเว็บไป n8n (อีเมล + LINE) ทุกครั้ง: สำเร็จ/ล้มเหลว เพราะอะไร
--              ใช้ดูตอนซ่อมระบบว่าแจ้งเตือนไม่เด้งเพราะ n8n ล่ม, ngrok หลุด หรือเว็บไม่ได้ส่ง
--              เขียนโดย /api/notify (service_role) · อ่านโดย /api/admin (service_role, ตรวจว่าเป็น ADMIN ก่อน)
--              ไม่เปิดให้ anon/authenticated อ่านเขียนตรง
--
-- ไม่แตะข้อมูลงานเดิม · รันซ้ำได้ (idempotent)
-- ก่อนรัน migration นี้ เว็บยังทำงานปกติ (แค่หน้า สุขภาพระบบ จะบอกว่ายังไม่มีประวัติ)

create table if not exists public.notify_log (
  id          bigserial primary key,
  ticket_no   text not null,
  event       text not null,
  ok          boolean not null,
  detail      text,
  created_at  timestamptz not null default now()
);
create index if not exists notify_log_created_idx on public.notify_log(created_at desc);

alter table public.notify_log enable row level security;
revoke all on public.notify_log from anon, authenticated;

-- ── ให้ profiles.role รับค่า ADMIN ได้ ─────────────────────────────────────
-- ฐานข้อมูลเดิมมี check constraint "profiles_role_check" ที่ยังไม่มี ADMIN (005 ไม่ได้แก้ให้)
-- → ตั้งบัญชีเป็น ADMIN แล้วขึ้น ERROR 23514 · ถ้ามีแถวที่ role เป็นค่าอื่นนอกจาก 4 ค่านี้ คำสั่งจะหยุดและไม่เปลี่ยนอะไร
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('ICO', 'ITL', 'ITM', 'ADMIN'));

-- ตรวจผล
select 'notify_log พร้อมใช้' as result, count(*) as rows from public.notify_log;

-- 012_bot_memory.sql — ความจำบทสนทนาของ "เลขา ICT" ใน LINE (ถามต่อได้ เช่น "แล้วเคสแรกใครทำ")
-- เก็บคำถาม/คำตอบล่าสุดต่อบัญชี LINE · บอตอ่านแค่ 10 คู่ล่าสุดภายใน 24 ชม. และลบของเก่ากว่า 7 วันทิ้งเอง
-- พิมพ์ "เริ่มคุยใหม่" ในแชตเพื่อล้างความจำ
-- ใช้ผ่าน service_role (Vercel) เท่านั้น — ไม่เปิดให้ anon/authenticated · รันซ้ำได้

create table if not exists public.bot_chat (
  id           bigint generated always as identity primary key,
  line_user_id text not null,
  role         text not null check (role in ('user', 'model')),
  content      text not null,
  created_at   timestamptz not null default now()
);
create index if not exists bot_chat_user_time_idx on public.bot_chat(line_user_id, created_at desc);

alter table public.bot_chat enable row level security;
revoke all on public.bot_chat from anon, authenticated;

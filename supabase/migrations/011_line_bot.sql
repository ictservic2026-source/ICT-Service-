-- 011_line_bot.sql — LINE OA แชตบอตสำหรับเจ้าหน้าที่ (ICO / ITL / IT Manager)
--
-- staff_line        บัญชี LINE ที่ผูกกับเจ้าหน้าที่ (1 คน : 1 LINE)
-- line_link_codes   รหัส 6 หลัก (อายุ 10 นาที) ที่เจ้าหน้าที่สร้างจากเว็บ แล้วพิมพ์ในแชต LINE เพื่อผูกบัญชี
-- bot_pending       สถานะค้างของบทสนทนา เช่น "รอพิมพ์เหตุผลตีกลับ ICT-2612-1" (อายุ 10 นาที)
--
-- ฝั่งเว็บ (ผู้ใช้ล็อกอิน) ใช้ได้แค่ RPC: create_line_link_code / unlink_my_line / my_line_link
-- บอต (Vercel /api/bot) ใช้ service_role key ฝั่งเซิร์ฟเวอร์เท่านั้น — ตารางเหล่านี้ไม่เปิดให้ anon/authenticated อ่านเขียนตรง
-- รันซ้ำได้ (idempotent)

create table if not exists public.staff_line (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  line_user_id text not null unique check (line_user_id ~ '^U[0-9a-f]{32}$'),
  line_name    text,
  linked_at    timestamptz not null default now()
);

create table if not exists public.line_link_codes (
  code       text primary key check (code ~ '^[0-9]{6}$'),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists line_link_codes_user_idx on public.line_link_codes(user_id);

create table if not exists public.bot_pending (
  line_user_id text primary key,
  kind         text not null,
  payload      jsonb not null default '{}'::jsonb,
  expires_at   timestamptz not null
);

alter table public.staff_line      enable row level security;
alter table public.line_link_codes enable row level security;
alter table public.bot_pending     enable row level security;
revoke all on public.staff_line, public.line_link_codes, public.bot_pending from anon, authenticated;

-- สร้างรหัสผูก LINE (ลบรหัสเก่าของตัวเองทิ้ง) — คืน { code, expires_at }
create or replace function public.create_line_link_code() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_code text;
  v_exp  timestamptz := now() + interval '10 minutes';
begin
  if auth.uid() is null or not public.ict_is_staff() then
    raise exception 'ต้องเข้าสู่ระบบด้วยบัญชีเจ้าหน้าที่' using errcode = '42501';
  end if;
  delete from public.line_link_codes where user_id = auth.uid() or expires_at < now();
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    begin
      insert into public.line_link_codes(code, user_id, expires_at) values (v_code, auth.uid(), v_exp);
      exit;
    exception when unique_violation then
      -- ชนกับรหัสที่ยังไม่หมดอายุของคนอื่น → สุ่มใหม่
    end;
  end loop;
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

-- สถานะการผูก LINE ของตัวเอง — null = ยังไม่ผูก
create or replace function public.my_line_link() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('line_name', s.line_name, 'linked_at', s.linked_at)
    from public.staff_line s where s.user_id = auth.uid()
$$;

create or replace function public.unlink_my_line() returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบ' using errcode = '42501'; end if;
  delete from public.staff_line where user_id = auth.uid();
  delete from public.line_link_codes where user_id = auth.uid();
end $$;

revoke all on function public.create_line_link_code() from public, anon;
revoke all on function public.my_line_link()          from public, anon;
revoke all on function public.unlink_my_line()        from public, anon;
grant execute on function public.create_line_link_code() to authenticated;
grant execute on function public.my_line_link()          to authenticated;
grant execute on function public.unlink_my_line()        to authenticated;

notify pgrst, 'reload schema';

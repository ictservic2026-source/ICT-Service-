-- 010_staff_signatures.sql — ลายเซ็นของ ICO / ITL / IT Manager (ใช้วางบนใบงาน FM-IC-001)
--
-- 1) profiles.signature_url  ลายเซ็นประจำตัวของเจ้าหน้าที่ เซ็นครั้งเดียว ใช้ซ้ำทุกงาน
--    ไฟล์อยู่ใน Storage ticket-files/signatures/ (โฟลเดอร์เดียวกับลายเซ็นหัวหน้างาน)
-- 2) tickets.itm_sig_url     ลายเซ็น IT Manager ต่อใบงาน (ico_sig_url / itl_sig_url มีอยู่แล้ว)
-- 3) set_my_signature(url)   ให้เจ้าหน้าที่ตั้ง/ลบลายเซ็นของตัวเองได้ โดยไม่ต้องเปิดสิทธิ์แก้ตาราง profiles
-- 4) ict_public_ticket       ไม่ส่ง itm_sig_url ให้ลิงก์สาธารณะ (เหมือน ico/itl)
-- รันซ้ำได้ (idempotent)

alter table public.profiles add column if not exists signature_url text;
alter table public.tickets  add column if not exists itm_sig_url  text;

comment on column public.profiles.signature_url is 'ลายเซ็นประจำตัว (URL ใน ticket-files/signatures/) ใช้แนบอัตโนมัติตอนส่งต่อ/อนุมัติ';
comment on column public.tickets.itm_sig_url    is 'ลายเซ็น IT Manager ตอนอนุมัติ (URL ใน ticket-files/signatures/)';

create or replace function public.set_my_signature(p_url text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.ict_is_staff() then
    raise exception 'ต้องเข้าสู่ระบบด้วยบัญชีเจ้าหน้าที่' using errcode = '42501';
  end if;
  if p_url is not null and (length(p_url) > 1000 or p_url !~ '^https://[^/]+/storage/v1/object/public/ticket-files/signatures/') then
    raise exception 'ลิงก์ลายเซ็นไม่ถูกต้อง' using errcode = '22023';
  end if;
  update public.profiles set signature_url = p_url where id = auth.uid();
  return p_url;
end $$;
revoke all on function public.set_my_signature(text) from public, anon;
grant execute on function public.set_my_signature(text) to authenticated;

create or replace function public.ict_public_ticket(t public.tickets, kind text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select to_jsonb(t) || jsonb_build_object(
    'approve_token', case when kind in ('approve', 'create')         then t.approve_token end,
    'survey_token',  case when kind in ('survey', 'track', 'create') then t.survey_token  end,
    'track_token',   case when kind in ('approve', 'track', 'create') then t.track_token  end,
    'ico_comment', null, 'itl_comment', null, 'itm_comment', null,
    'ico_sig_url', null, 'itl_sig_url', null, 'itm_sig_url', null
  )
$$;
revoke all on function public.ict_public_ticket(public.tickets, text) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- 015_close_result.sql — ตัวเลือก "ผลลัพธ์" ตอนปิดงานชุดใหม่
--   RESOLVED ซ่อม/แก้ไขแล้ว · REPLACED เปลี่ยนอุปกรณ์ · SERVICE ให้บริการตามที่ขอ · UNRESOLVED แก้ไม่ได้
--   PARTIAL / OUTSOURCE ไม่มีให้เลือกแล้ว แต่ยังรับไว้สำหรับงานเก่า
-- ฐานเดิมอาจมี check constraint ของคอลัมน์นี้ที่ไม่รู้จักค่าใหม่ → แทนด้วยชุดนี้
-- ไม่แตะข้อมูลงาน · รันซ้ำได้ · ควรรันก่อน deploy หน้าเว็บ
begin;

do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.ticket_services'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%close_result%' loop
    execute format('alter table public.ticket_services drop constraint %I', c);
  end loop;
end $$;

alter table public.ticket_services add constraint ticket_services_close_result_chk
  check (close_result is null or close_result in ('RESOLVED', 'REPLACED', 'SERVICE', 'UNRESOLVED', 'PARTIAL', 'OUTSOURCE'));

commit;

select '015 พร้อมใช้' as result;

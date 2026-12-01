-- ═══════════════════════════════════════════════════════════════════════════
-- 007_work_status_pr.sql — สถานะหน้างาน "🛒 รอเปิด PR / ขอซื้อ" (WS_PR)
-- ใช้กับงานที่ IT Manager อนุมัติแล้ว (ขั้น "อนุมัติแล้ว · รอดำเนินการ/ปิดงาน") แต่ยังต้องเปิด PR / รออะไหล่
-- ใส่เฉพาะคอลัมน์ที่ตาราง work_status_master มีจริง · รันซ้ำได้
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare cols text; vals text;
begin
  if to_regclass('public.work_status_master') is null then
    raise notice 'ไม่มีตาราง work_status_master — ข้าม (หน้าเว็บใช้รายการสำรองในโค้ด)';
    return;
  end if;
  if exists (select 1 from public.work_status_master where code = 'WS_PR') then return; end if;
  select string_agg(quote_ident(k), ', '), string_agg(quote_literal(v), ', ') into cols, vals
    from (values ('code', 'WS_PR'), ('name_th', 'รอเปิด PR / ขอซื้อ'), ('category', 'PROCUREMENT'),
                 ('category_th', 'จัดซื้อ/จัดหา'), ('icon', '🛒'), ('color', '#f59e0b'), ('sort_order', '4')) d(k, v)
   where exists (select 1 from information_schema.columns c
                  where c.table_schema = 'public' and c.table_name = 'work_status_master' and c.column_name = d.k);
  execute format('insert into public.work_status_master (%s) values (%s)', cols, vals);
end $$;

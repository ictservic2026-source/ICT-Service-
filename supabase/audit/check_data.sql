-- ═══════════════════════════════════════════════════════════════════════════
-- check_data.sql — ตรวจข้อมูลที่ย้ายมาจาก Google Sheet ว่าเข้ากับระบบใหม่หรือยัง
-- อ่านอย่างเดียว (ไม่แก้ข้อมูล) · วางทั้งไฟล์ใน Supabase → SQL Editor แล้วกด Run
-- ผลลัพธ์: 1 แถวต่อ 1 ข้อตรวจ  (problem = จำนวนแถวที่มีปัญหา, sample = ตัวอย่าง ตัดที่ 400 ตัวอักษร)
--   level: ERROR = ระบบใหม่ใช้งานไม่ได้/ผิดกติกา · WARN = ควรตรวจดู · INFO = ข้อมูลประกอบ
-- ═══════════════════════════════════════════════════════════════════════════
with
t   as (select *, to_jsonb(x) as j from public.tickets x),
s   as (select * from public.ticket_services),
l   as (select * from public.tickets_log),
v   as (select * from public.ticket_survey),
p   as (select * from public.profiles),
email_re as (select '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'::text as re),
checks(level, area, check_name, problem, sample) as (
  -- ───── ผู้ใช้ (profiles)
  select 'ERROR', 'profiles', 'role ไม่ใช่ ICO/ITL/ITM/ADMIN (ล็อกอินไม่ได้) — ระวังตัวพิมพ์เล็ก/ช่องว่าง',
         count(*), string_agg(coalesce(email, id::text) || ' [' || coalesce(role, 'null') || ']', ', ')
    from (select * from p where role is null or role not in ('ICO','ITL','ITM','ADMIN') limit 1000) z
  union all
  select 'ERROR', 'profiles', 'บัญชีใน Auth ที่ไม่มีแถวใน profiles (ล็อกอินแล้วขึ้น "ไม่พบสิทธิ์ผู้ใช้งาน")',
         count(*), string_agg(u.email, ', ')
    from auth.users u left join p on p.id = u.id where p.id is null
  union all
  select 'WARN', 'profiles', 'profiles ที่ไม่มีบัญชีใน Auth (id ไม่ตรง — มักเกิดตอน import)',
         count(*), string_agg(coalesce(p.email, p.id::text), ', ')
    from p left join auth.users u on u.id = p.id where u.id is null
  union all
  select 'INFO', 'profiles', 'จำนวนผู้ใช้ตาม role',
         count(*), string_agg(r || ': ' || n, ', ')
    from (select coalesce(role,'null') r, count(*) n from p group by 1 order by 1) z

  -- ───── ใบงาน (tickets)
  union all
  select 'ERROR', 'tickets', 'status ไม่อยู่ในระบบใหม่ (OPEN, MGR_WAIT, ICO_WORK, ITL_WAIT, ITM_WAIT, ICO_FINAL, DONE, REJECTED, CANCELLED)',
         count(*), string_agg(ticket_no || ' [' || coalesce(status,'null') || ']', ', ')
    from t where status is null or status not in ('OPEN','MGR_WAIT','ICO_WORK','ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE','REJECTED','CANCELLED')
  union all
  select 'WARN', 'tickets', 'เลขที่งานไม่ใช่รูปแบบ ICT-YYMM-N (มีช่องว่าง/ตัวพิมพ์เล็ก/รูปแบบเก่า)',
         count(*), string_agg('"' || ticket_no || '"', ', ')
    from t where ticket_no !~ '^ICT-[0-9]{4}-[0-9]+$'
  union all
  select 'ERROR', 'tickets', 'ไม่มี token (ยังไม่ได้รัน migration 001 หรือ import หลังรัน) — ลิงก์อนุมัติ/ติดตาม/ประเมินใช้ไม่ได้',
         count(*), string_agg(ticket_no, ', ')
    from t where coalesce(j->>'approve_token','') = '' or coalesce(j->>'survey_token','') = '' or coalesce(j->>'track_token','') = ''
  union all
  select 'WARN', 'tickets', 'ข้อมูลจำเป็นว่าง (ชื่อผู้แจ้ง / แผนก / สถานที่ / รายละเอียด / อีเมล)',
         count(*), string_agg(ticket_no, ', ')
    from t where btrim(coalesce(requester_name,'')) = '' or btrim(coalesce(department,'')) = '' or btrim(coalesce(location,'')) = ''
              or btrim(coalesce(issue_detail,'')) = '' or btrim(coalesce(requester_email,'')) = '' or btrim(coalesce(manager_email,'')) = ''
  union all
  select 'WARN', 'tickets', 'อีเมลผู้แจ้ง/หัวหน้า รูปแบบผิด หรือมีตัวพิมพ์ใหญ่/ช่องว่าง (ค้นหางานด้วยอีเมลจะไม่เจอ)',
         count(*), string_agg(ticket_no, ', ')
    from t, email_re e
   where (coalesce(requester_email,'') <> '' and (requester_email !~ e.re or requester_email <> lower(btrim(requester_email))))
      or (coalesce(manager_email,'')   <> '' and (manager_email   !~ e.re or manager_email   <> lower(btrim(manager_email))))
  union all
  select 'ERROR', 'tickets', 'ปีผิด — ปี พ.ศ. (เช่น 2568) หรือก่อน 2015 / อนาคต (Dashboard และรายงานจะเพี้ยน)',
         count(*), string_agg(ticket_no || ' [' || coalesce(to_char(request_date,'YYYY-MM-DD'),'null') || ']', ', ')
    from t where request_date is null or request_date > now() + interval '1 day' or request_date < '2015-01-01'
              or extract(year from required_date) > extract(year from now()) + 5
              or extract(year from closed_at)     > extract(year from now()) + 1
  union all
  select 'WARN', 'tickets', 'เลขเดือนในเลขที่งาน ไม่ตรงกับวันที่แจ้ง (อาจเป็นวันที่ผิด หรือสลับวัน/เดือน)',
         count(*), string_agg(ticket_no || ' [' || to_char(request_date at time zone 'Asia/Bangkok','YYYY-MM-DD') || ']', ', ')
    from t where ticket_no ~ '^ICT-[0-9]{4}-' and request_date is not null
              and substr(ticket_no, 5, 4) <> to_char(request_date at time zone 'Asia/Bangkok', 'YYMM')
  union all
  select 'WARN', 'tickets', 'DONE แต่ไม่มีวันปิดงาน (closed_at) — คำนวณเวลาปิดงานใน Dashboard ไม่ได้',
         count(*), string_agg(ticket_no, ', ')
    from t where status = 'DONE' and closed_at is null
  union all
  select 'WARN', 'tickets', 'ปิดงานก่อนวันที่แจ้ง',
         count(*), string_agg(ticket_no, ', ')
    from t where closed_at < request_date
  union all
  select 'WARN', 'tickets', 'ผลอนุมัติหัวหน้า (mgr_status) ไม่ใช่ APPROVED/REJECTED',
         count(*), string_agg(ticket_no || ' [' || mgr_status || ']', ', ')
    from t where mgr_status is not null and mgr_status not in ('APPROVED','REJECTED')
  union all
  select 'WARN', 'tickets', 'ผ่านหัวหน้าแล้ว (ICO_WORK ขึ้นไป) แต่ไม่มีผลอนุมัติหัวหน้า',
         count(*), string_agg(ticket_no, ', ')
    from t where status in ('ICO_WORK','ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE') and mgr_status is null
  union all
  select 'WARN', 'tickets', 'ผ่าน ITL แล้ว (ITM_WAIT / ICO_FINAL / DONE) แต่ไม่มีชื่อ/ผล ITL',
         count(*), string_agg(ticket_no, ', ')
    from t where status in ('ITM_WAIT','ICO_FINAL','DONE') and (itl_status is null or btrim(coalesce(itl_name,'')) = '')
  union all
  select 'WARN', 'tickets', 'ผ่าน IT Manager แล้ว (ICO_FINAL / DONE) แต่ไม่มีชื่อ/ผล ITM',
         count(*), string_agg(ticket_no, ', ')
    from t where status in ('ICO_FINAL','DONE') and (itm_status is null or btrim(coalesce(itm_name,'')) = '')
  union all
  select 'WARN', 'tickets', 'ไฟล์แนบ/รูป ไม่ได้อยู่ใน Supabase Storage (เช่นลิงก์ Google Drive) — อาจเปิดไม่ได้หรือดาวน์โหลด PDF ไม่ติด',
         count(*), string_agg(ticket_no, ', ')
    from t where exists (select 1 from unnest(coalesce(issue_img_url,'{}') || coalesce(attachment_url,'{}')) u
                          where u !~ '\.supabase\.co/storage/')
  union all
  select 'INFO', 'tickets', 'จำนวนใบงานตามสถานะ',
         count(*), string_agg(st || ': ' || n, ', ')
    from (select coalesce(status,'null') st, count(*) n from t group by 1 order by 2 desc) z
  union all
  select 'INFO', 'tickets', 'ชื่อแผนกที่ใช้ (ตรวจชื่อสะกดต่างกันของแผนกเดียวกัน)',
         count(*), string_agg('"' || d || '": ' || n, ', ')
    from (select department d, count(*) n from t group by 1 order by 1) z

  -- ───── รายละเอียดงาน (ticket_services)
  union all
  select 'ERROR', 'services', 'ticket_services ที่ไม่มีใบงานคู่กัน',
         count(*), string_agg(s.ticket_no, ', ')
    from s left join t on t.ticket_no = s.ticket_no where t.ticket_no is null
  union all
  select 'WARN', 'services', 'ส่งต่อ ITL แล้ว (ITL_WAIT ขึ้นไป) แต่ไม่มีรายละเอียดงาน — เปิดดู/อนุมัติแล้วข้อมูลว่าง',
         count(*), string_agg(t.ticket_no, ', ')
    from t left join s on s.ticket_no = t.ticket_no
   where t.status in ('ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE') and s.ticket_no is null
  union all
  select 'ERROR', 'services', 'work_owner ไม่ใช่ ICO/ITL',
         count(*), string_agg(ticket_no || ' [' || coalesce(work_owner,'null') || ']', ', ')
    from s where work_owner is null or work_owner not in ('ICO','ITL')
  union all
  select 'WARN', 'services', 'priority ไม่ใช่ NORMAL/URGENT',
         count(*), string_agg(ticket_no || ' [' || priority || ']', ', ')
    from s where priority is not null and priority not in ('NORMAL','URGENT')
  union all
  select 'WARN', 'services', 'job_category ไม่อยู่ในรายการ (Hardware/Computer/Accessary/Software/Network/Cross Dept./Other) (กราฟแยกประเภทจะตกหล่น)',
         count(*), string_agg(ticket_no || ' [' || job_category || ']', ', ')
    from s where job_category is not null and job_category not in ('Hardware','Computer','Accessary','Software','Network','Cross Dept.','Other')
  union all
  select 'WARN', 'services', 'close_result ไม่ใช่ RESOLVED/PARTIAL/REPLACED/OUTSOURCE',
         count(*), string_agg(ticket_no || ' [' || close_result || ']', ', ')
    from s where close_result is not null and close_result not in ('RESOLVED','PARTIAL','REPLACED','OUTSOURCE')
  union all
  select 'WARN', 'services', 'ค่าใช้จ่ายติดลบ หรือสูงผิดปกติ (> 1,000,000)',
         count(*), string_agg(ticket_no || ' [' || repair_cost || ']', ', ')
    from s where repair_cost < 0 or repair_cost > 1000000
  union all
  select 'WARN', 'services', 'สถานะงาน (work_status) ไม่มีใน work_status_master',
         count(*), string_agg(ticket_no || ' [' || work_status || ']', ', ')
    from s where work_status is not null
              and to_regclass('public.work_status_master') is not null
              and not exists (select 1 from public.work_status_master m where m.code = s.work_status)

  -- ───── ประวัติ (tickets_log)
  union all
  select 'ERROR', 'logs', 'log ที่ไม่มีใบงานคู่กัน',
         count(*), string_agg(distinct l.ticket_no, ', ')
    from l left join t on t.ticket_no = l.ticket_no where t.ticket_no is null
  union all
  select 'WARN', 'logs', 'step_name / status ของ log ไม่อยู่ในระบบใหม่ (ไทม์ไลน์จะแสดงไม่ถูก)',
         count(*), string_agg(distinct coalesce(step_name,'null') || '/' || coalesce(status,'null'), ', ')
    from l where step_name is null or status is null
              or step_name not in ('MANAGER_APPROVE','ICO_CHECK','ICT_ACTION','ITL_WORK','ITL_APPROVE','IT_MGR_APPROVE','WORK_STATUS')
              or status not in ('DRAFT','SUBMITTED','DIRECT_FORWARD_ITL','DONE','COMMENT','INTERNAL_NOTE','APPROVED','REJECTED','CANCELLED','BACK_TO_ITL','BACK_TO_ICO','WORK_STATUS')
  union all
  select 'INFO', 'logs', 'ใบงานที่ไม่มีประวัติเลย (ไทม์ไลน์ว่าง — ปกติสำหรับข้อมูลเก่าจาก Sheet)',
         count(*), string_agg(t.ticket_no, ', ')
    from t where not exists (select 1 from l where l.ticket_no = t.ticket_no)

  -- ───── แบบประเมิน (ticket_survey)
  union all
  select 'ERROR', 'survey', 'แบบประเมินที่ไม่มีใบงานคู่กัน',
         count(*), string_agg(v.ticket_no, ', ')
    from v left join t on t.ticket_no = v.ticket_no where t.ticket_no is null
  union all
  select 'ERROR', 'survey', 'ประเมินซ้ำมากกว่า 1 ใบต่องาน (migration 001 จะรันไม่ผ่าน)',
         count(*), string_agg(ticket_no || ' x' || n, ', ')
    from (select ticket_no, count(*) n from v group by 1 having count(*) > 1) z
  union all
  select 'WARN', 'survey', 'มีแบบประเมิน แต่งานยังไม่ปิด',
         count(*), string_agg(v.ticket_no || ' [' || t.status || ']', ', ')
    from v join t on t.ticket_no = v.ticket_no where t.status not in ('DONE','ICO_FINAL')
  union all
  select 'WARN', 'survey', 'คะแนนเกินช่วง (ข้อ 1-2 ≤ 30, ข้อ 3 ≤ 20, ข้อ 4-5 ≤ 10)',
         count(*), string_agg(ticket_no, ', ')
    from v where score_q1 not between 0 and 30 or score_q2 not between 0 and 30 or score_q3 not between 0 and 20
              or score_q4 not between 0 and 10 or score_q5 not between 0 and 10
  union all
  select 'WARN', 'survey', 'คะแนนรวมในใบงาน (survey_score) ไม่ตรงกับแบบประเมิน',
         count(*), string_agg(t.ticket_no || ' [' || coalesce(t.survey_score::text,'null') || ' vs ' || v.score_total || ']', ', ')
    from v join t on t.ticket_no = v.ticket_no where t.survey_score is distinct from v.score_total
)
select level, area, check_name, problem,
       case when problem = 0 then '✓' else left(sample, 400) end as sample
  from checks
 order by case level when 'ERROR' then 1 when 'WARN' then 2 else 3 end, problem = 0, area;

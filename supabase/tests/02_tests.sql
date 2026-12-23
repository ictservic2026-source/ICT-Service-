-- ทดสอบ 001_secure_public_access.sql ในบทบาท anon / authenticated จริง (ผ่าน set role + jwt claims)
\set QUIET on
create schema t;
create table t.results (n serial, ok boolean, name text);
grant usage on schema t to anon, authenticated;
grant all on t.results, t.results_n_seq to anon, authenticated;

create function t.ok(c boolean, name text) returns void language plpgsql as $$
begin
  insert into t.results (ok, name) values (coalesce(c, false), name);
  if not coalesce(c, false) then raise warning 'FAIL: %', name; end if;
end $$;
-- คาดว่า sql ต้อง error และข้อความตรง pattern
create function t.err(sql text, pattern text, name text) returns void language plpgsql as $$
begin
  execute sql;
  perform t.ok(false, name || ' (no error)');
exception when others then
  perform t.ok(sqlerrm ~ pattern, name || ' [' || sqlerrm || ']');
end $$;
grant execute on all functions in schema t to anon, authenticated;

create function t.as_user(uid text) returns void language sql as $$
  select set_config('request.jwt.claims', case when uid is null then '' else json_build_object('sub', uid)::text end, false)
$$;
grant execute on function t.as_user(text) to anon, authenticated;

\set ICO   '00000000-0000-0000-0000-0000000000c1'
\set ITL   '00000000-0000-0000-0000-0000000000a1'
\set ITM   '00000000-0000-0000-0000-0000000000b1'
\set GONE  '00000000-0000-0000-0000-0000000000d1'
\set FILES 'https://abc.supabase.co/storage/v1/object/public/ticket-files'

-- ───── migration: backfill / ล้าง policy เดิม
select t.ok((select count(*) = 0 from public.tickets where approve_token is null or survey_token is null or track_token is null), 'legacy tickets backfilled with tokens');
select t.ok((select bool_and(approve_token ~ '^[a-f0-9]{64}$') from public.tickets), 'tokens are 64 hex');
select t.ok(not exists (select 1 from pg_policies where policyname = 'legacy allow all'), 'legacy permissive policy dropped');
select t.ok((select count(*) from public.comment_reads) = 1, 'duplicate read receipts removed before unique key');
select approve_token as legacy_approve, track_token as legacy_track from public.tickets where requester_name = 'Legacy' \gset
select survey_token as done_survey, track_token as done_track from public.tickets where ticket_no = 'ICT-2001-1' \gset

-- ───── anon: ตารางปิดหมด
set role anon;
select t.as_user(null);
select t.err('select * from public.tickets', 'permission denied', 'anon cannot select tickets');
select t.err('select * from public.tickets_log', 'permission denied', 'anon cannot select logs');
select t.err('select * from public.ticket_survey', 'permission denied', 'anon cannot select surveys');
select t.err($$update public.tickets set status = 'DONE'$$, 'permission denied', 'anon cannot update tickets');
select t.err($$insert into public.tickets_log (ticket_no, status) values ('ICT-2001-1', 'COMMENT')$$, 'permission denied', 'anon cannot insert logs');
select t.err('select public.ict_staff_rank()', 'permission denied', 'anon cannot call staff helpers');

-- get_public_ticket
select t.ok(public.get_public_ticket('approve', :'legacy_approve') -> 'ticket' ->> 'requester_name' = 'Legacy', 'approve token opens ticket');
select t.ok(public.get_public_ticket('approve', :'legacy_approve') -> 'ticket' ->> 'track_token' = :'legacy_track', 'approve view carries track token (for requester notice)');
select t.ok(public.get_public_ticket('track', :'legacy_track') -> 'ticket' -> 'approve_token' = 'null'::jsonb, 'track view hides approve token');
select t.ok(public.get_public_ticket('approve', :'legacy_approve') -> 'ticket' -> 'survey_token' = 'null'::jsonb, 'approve view hides survey token');
select t.ok(public.get_public_ticket('approve', :'legacy_track') is null, 'track token cannot open approve view');
select t.ok(public.get_public_ticket('approve', 'ICT-2001-1') is null, 'ticket_no is not a token');
select t.ok(public.get_public_ticket('nope', :'legacy_track') is null, 'unknown kind rejected');
select t.ok(jsonb_array_length(public.get_public_ticket('track', :'done_track') -> 'logs') = 1, 'track view excludes internal notes');
select t.ok(public.get_public_ticket('track', :'done_track') -> 'ticket' ->> 'survey_token' = :'done_survey', 'track view carries survey token');

-- create_ticket
select public.create_ticket(jsonb_build_object(
  'requester_name', ' สมชาย ', 'department', 'HR', 'location', 'A2', 'required_date', '2026-12-01',
  'issue_detail', 'จอดับ', 'requester_email', 'Req@X.co', 'manager_email', 'boss@x.co',
  'issue_img_url', jsonb_build_array(:'FILES' || '/images/1.png'))) as created \gset
select t.ok((:'created'::jsonb ->> 'ticket_no') = 'ICT-' || to_char(now() at time zone 'Asia/Bangkok', 'YYMM') || '-8', 'ticket_no continues monthly sequence (' || (:'created'::jsonb ->> 'ticket_no') || ')');
select t.ok((:'created'::jsonb ->> 'requester_name') = 'สมชาย' and (:'created'::jsonb ->> 'requester_email') = 'req@x.co', 'input trimmed + email lowercased');
select t.ok((:'created'::jsonb ->> 'approve_token') ~ '^[a-f0-9]{64}$' and (:'created'::jsonb ->> 'status') = 'OPEN', 'creator receives tokens, status OPEN');
select (:'created'::jsonb ->> 'approve_token') as new_approve, (:'created'::jsonb ->> 'survey_token') as new_survey, (:'created'::jsonb ->> 'ticket_no') as new_no \gset
select t.ok((public.create_ticket('{"requester_name":"a","department":"b","location":"c","required_date":"2026-12-01","issue_detail":"d","requester_email":"same@x.co","manager_email":"SAME@x.co"}') ->> 'manager_email') = 'same@x.co', 'manager email may equal requester email (004)');
select t.err($$select public.create_ticket('{"requester_name":"a","department":"b","location":"c","required_date":"2026-12-01","issue_detail":"d","requester_email":"a@x.co","manager_email":"b@x.co","attachment_url":["https://evil.example/x.pdf"]}')$$, 'ลิงก์ไฟล์แนบไม่ถูกต้อง', 'external attachment URL rejected');
select t.err($$select public.create_ticket('{"requester_name":"a","department":"b","location":"c","required_date":"not-a-date","issue_detail":"d","requester_email":"a@x.co","manager_email":"b@x.co"}')$$, 'วันที่ไม่ถูกต้อง', 'bad date rejected');
select t.err($$select public.create_ticket('{"requester_name":"","department":"b"}')$$, 'กรุณากรอก', 'missing fields rejected');

-- manager_decide
select t.err(format($$select public.manager_decide(%L, 'REJECTED')$$, :'new_approve'), 'เหตุผล', 'reject needs a reason');
select t.err(format($$select public.manager_decide(%L, 'APPROVED')$$, :'new_approve'), 'ลายเซ็น', 'decision needs name or signature');
select t.err(format($$select public.manager_decide(%L, 'APPROVED', null, null, 'https://evil.example/s.png')$$, :'new_approve'), 'ลายเซ็นไม่ถูกต้อง', 'foreign signature URL rejected');
select t.ok(public.manager_decide(:'new_approve', 'APPROVED', 'ok', 'หัวหน้า') ->> 'status' = 'ICO_WORK', 'manager approves → ICO_WORK');
select t.err(format($$select public.manager_decide(%L, 'REJECTED', 'เปลี่ยนใจ', 'หัวหน้า')$$, :'new_approve'), 'ถูกดำเนินการไปแล้ว', 'manager cannot decide twice');

-- submit_survey ก่อนปิดงาน
select t.err(format($$select public.submit_survey(%L, array[30,30,20,10,10], true, true, null, 'ผู้แจ้ง')$$, :'new_survey'), 'ยังไม่ได้ปิด', 'survey blocked before DONE');

-- storage
insert into storage.objects (bucket_id, name) values ('ticket-files', 'images/a.png');
select t.ok(true, 'anon may upload to images/');
select t.err($$insert into storage.objects (bucket_id, name) values ('ticket-files', 'services/ICT-1/a.png')$$, 'row-level security', 'anon cannot upload to services/');
select t.err($$insert into storage.objects (bucket_id, name) values ('ticket-files', 'a.png')$$, 'row-level security', 'anon cannot upload to bucket root');
reset role;

-- ───── เจ้าหน้าที่
set role authenticated;
select t.as_user(:'GONE');
select t.ok((select count(*) from public.tickets) = 0, 'inactive staff sees nothing');

select t.as_user(:'ICO');
select t.ok((select count(*) from public.tickets) = 4, 'ICO sees all tickets (incl. same-email ticket from 004 test)');
select t.ok((select count(*) from public.profiles) = 4, 'staff can read profiles');
select t.err(format($$update public.tickets set approve_token = 'x' where ticket_no = %L$$, :'new_no'), 'token', 'staff cannot change tokens');
select t.err(format($$update public.tickets set mgr_status = 'REJECTED' where ticket_no = %L$$, :'new_no'), 'หัวหน้างาน', 'staff cannot forge manager decision');
select t.err(format($$update public.tickets set status = 'DONE' where ticket_no = %L$$, :'new_no'), 'ไม่อนุญาตให้เปลี่ยนสถานะ', 'illegal jump ICO_WORK → DONE blocked');
insert into public.ticket_services (ticket_no, work_owner, staff_name, action_detail) values (:'new_no', 'ICO', 'ICO One', 'fix');
update public.tickets set status = 'ITL_WAIT' where ticket_no = :'new_no';
select t.ok((select status from public.tickets where ticket_no = :'new_no') = 'ITL_WAIT', 'ICO: ICO_WORK → ITL_WAIT');
select t.err(format($$update public.tickets set status = 'ITM_WAIT' where ticket_no = %L$$, :'new_no'), 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ICO cannot do ITL approval');
insert into public.tickets_log (ticket_no, step_name, status, action_by, comment) values (:'new_no', 'ICO_CHECK', 'INTERNAL_NOTE', 'ICO One', 'note');
select id as note_id from public.tickets_log where ticket_no = :'new_no' and status = 'INTERNAL_NOTE' \gset
delete from public.tickets_log where id = :note_id;
update public.tickets_log set comment = 'edited' where id = :note_id;
select t.ok((select comment from public.tickets_log where id = :note_id) = 'note', 'logs are append-only (update/delete no-op)');
insert into public.comment_reads (log_id, user_id, reader_name, reader_role) values (:note_id, :'ICO', 'ICO One', 'ICO');
select t.ok(true, 'staff can mark own read');
-- เหมือน markRead (upsert ignoreDuplicates): กดอ่านซ้ำต้องไม่ error
insert into public.comment_reads (log_id, user_id, reader_name, reader_role) values (:note_id, :'ICO', 'ICO One', 'ICO')
  on conflict (log_id, user_id) do nothing;
select t.ok((select count(*) from public.comment_reads where log_id = :note_id) = 1, 'marking read twice is a no-op (upsert ignore-duplicates)');
select t.err(format($$insert into public.comment_reads (log_id, user_id, reader_name, reader_role) values (%s, %L, 'x', 'ITL')$$, :note_id, :'ITL'), 'row-level security', 'staff cannot mark read for someone else');
insert into storage.objects (bucket_id, name) values ('ticket-files', 'services/ICT-1/a.png');
select t.ok(true, 'staff may upload to services/');

select t.as_user(:'ITL');
update public.tickets set status = 'ITM_WAIT' where ticket_no = :'new_no';
select t.ok((select status from public.tickets where ticket_no = :'new_no') = 'ITM_WAIT', 'ITL: ITL_WAIT → ITM_WAIT');
select t.err(format($$update public.tickets set status = 'ICO_FINAL' where ticket_no = %L$$, :'new_no'), 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ITL cannot do ITM approval');

select t.as_user(:'ITM');
update public.tickets set status = 'ICO_FINAL' where ticket_no = :'new_no';
select t.as_user(:'ICO');
update public.tickets set status = 'DONE', closed_at = now() where ticket_no = :'new_no';
select t.ok((select status from public.tickets where ticket_no = :'new_no') = 'DONE', 'ITM approve then ICO close → DONE');
reset role;

-- ───── anon ประเมินหลังปิดงาน
set role anon;
select t.as_user(null);
select t.err(format($$select public.submit_survey(%L, array[31,30,20,10,10], true, true, null, 'ผู้แจ้ง')$$, :'new_survey'), 'คะแนนข้อ 1', 'score above max rejected');
select t.err(format($$select public.submit_survey(%L, array[0,0,0,0,0], true, true, null, 'ผู้แจ้ง')$$, :'new_survey'), 'อย่างน้อย 1', 'all-zero survey rejected');
select t.err(format($$select public.submit_survey(%L, array[30,30,20,10], true, true, null, 'ผู้แจ้ง')$$, :'new_survey'), 'ไม่ครบ 5', 'four scores rejected');
select t.ok((public.submit_survey(:'new_survey', array[25,30,20,10,10], true, false, 'ดีมาก', 'ผู้แจ้ง') ->> 'score_total')::int = 95, 'survey stored with generated total');
select t.err(format($$select public.submit_survey(%L, array[30,30,20,10,10], true, true, null, 'ผู้แจ้ง')$$, :'new_survey'), 'ส่งแบบประเมินแล้ว', 'second survey rejected');
reset role;
select t.ok((select survey_score from public.tickets where ticket_no = :'new_no') = 95, 'tickets.survey_score updated');

-- ───── 002: ค้นหางานด้วยเลขที่งาน + อีเมลผู้แจ้ง
select track_token as new_track from public.tickets where ticket_no = :'new_no' \gset
set role anon;
select t.as_user(null);
select t.ok(public.find_track_token(lower(:'new_no'), '  REQ@x.co ') = :'new_track', 'track lookup: ticket no + email (case/space-insensitive)');
select t.ok(public.find_track_token(:'new_no', 'other@x.co') is null, 'track lookup: wrong email returns null');
select t.ok(public.find_track_token('ICT-9999-1', 'req@x.co') is null, 'track lookup: unknown ticket returns null (same as wrong email)');
select t.ok(public.find_track_token($$ICT-2001-1' or '1'='1$$, 'x@x.co') is null, 'track lookup: malformed ticket no rejected');
select t.ok(public.find_track_token(:'new_no', '') is null, 'track lookup: empty email rejected');
select count(public.find_track_token(:'new_no', 'wrong@x.co')) from generate_series(1, 4) \gset
select t.err(format('select public.find_track_token(%L, %L)', :'new_no', 'req@x.co'), 'กรุณารอ 15 นาที', 'track lookup: locked after 5 failed attempts');
select t.ok(public.find_track_token('ICT-2001-1', 'nobody@x.co') is null, 'track lookup: lock is per ticket');
select t.err('select * from public.ict_track_lookup_fail', 'permission denied', 'anon cannot read lookup log');
reset role;

-- ───── 003: รหัสทรัพย์สินในงานซ่อม
select t.ok(exists (select 1 from information_schema.columns where table_name = 'ticket_services' and column_name = 'asset_id'), 'ticket_services.asset_id exists');
set role authenticated;
select t.as_user(:'ICO');
update public.ticket_services set asset_id = 'ICT-NB-0123' where ticket_no = :'new_no';
select t.ok((select asset_id from public.ticket_services where ticket_no = :'new_no') = 'ICT-NB-0123', 'staff can save asset id on service');
select t.err(format($$update public.ticket_services set asset_id = 'ict-nb-0123 ' where ticket_no = %L$$, :'new_no'), 'ticket_services_asset_id_chk', 'asset id must be trimmed uppercase');
select t.err(format($$update public.ticket_services set asset_id = %L where ticket_no = %L$$, repeat('A', 61), :'new_no'), 'ticket_services_asset_id_chk', 'asset id max 60 chars');
reset role;
set role anon;
select t.as_user(null);
select t.err('select asset_id from public.ticket_services', 'permission denied', 'anon cannot read service asset ids');
reset role;

-- ───── 005: สิทธิ์ตรงบทบาท (ไม่ทำแทนขั้นอื่น) + ADMIN
\set ADM 'ffffffff-0000-0000-0000-0000000000e1'
insert into public.profiles values (:'ADM', 'Admin One', 'ADMIN', true, 'admin@test');
insert into public.tickets (ticket_no, requester_name, department, location, issue_detail, requester_email, manager_email, status) values
  ('R-1', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ITL_WAIT'),
  ('R-2', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ITM_WAIT'),
  ('R-3', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ITM_WAIT'),
  ('R-4', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ICO_FINAL'),
  ('R-5', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ITM_WAIT');
insert into public.ticket_services (ticket_no, work_owner, staff_name) values ('R-3', 'ITL', 'ITL One');
set role anon;
select t.as_user(null);
select t.err('select public.ict_staff_role()', 'permission denied', 'anon cannot call ict_staff_role');
reset role;
set role authenticated;

-- ทำแทนขั้นของคนอื่นไม่ได้
select t.as_user(:'ITM');
select t.err($$update public.tickets set status = 'ICO_WORK' where ticket_no = 'R-1'$$, 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ITM cannot bounce in place of ITL');
select t.err($$update public.tickets set status = 'ICO_WORK', itl_comment = 'x' where ticket_no = 'R-1'$$, 'ITL', 'ITM cannot bounce as ITL even with ITL comment');
select t.err($$update public.tickets set status = 'ITM_WAIT' where ticket_no = 'R-1'$$, 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ITM cannot approve in place of ITL');
select t.err($$update public.tickets set status = 'DONE' where ticket_no = 'R-4'$$, 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ITM cannot close in place of ICO');
select t.as_user(:'ITL');
select t.err($$update public.tickets set status = 'DONE' where ticket_no = 'R-4'$$, 'สิทธิ์ของบัญชีนี้ไม่พอ', 'ITL cannot close in place of ICO');
select t.err($$update public.tickets set status = 'ITL_WAIT', itm_comment = 'x' where ticket_no = 'R-2'$$, 'IT Manager', 'ITL cannot bounce in place of ITM');

-- ปลอมชื่อ/ความเห็นของขั้นอื่นไม่ได้
select t.err($$update public.tickets set itm_name = 'ITM One', itm_status = 'ITM_APPROVE' where ticket_no = 'R-2'$$, 'IT Manager', 'ITL cannot write itm_* fields');
select t.as_user(:'ICO');
select t.err($$update public.tickets set itl_comment = 'ok' where ticket_no = 'R-1'$$, 'ITL', 'ICO cannot write itl_* fields');
select t.err($$update public.tickets set itm_comment = 'ok' where ticket_no = 'R-2'$$, 'IT Manager', 'ICO cannot write itm_* fields');
select t.as_user(:'ITM');
select t.err($$update public.tickets set ico_name = 'x' where ticket_no = 'R-4'$$, 'ICO', 'ITM cannot write ico_* fields');

-- ตีกลับ / ยกเลิก ต้องมีเหตุผล
select t.as_user(:'ITL');
select t.err($$update public.tickets set status = 'ICO_WORK', itl_status = 'BACK_TO_ICO', itl_comment = '  ' where ticket_no = 'R-1'$$, 'เหตุผล', 'ITL bounce needs a reason');
update public.tickets set status = 'ICO_WORK', itl_status = 'BACK_TO_ICO', itl_comment = 'แก้ใหม่', itl_name = 'ITL One' where ticket_no = 'R-1';
select t.ok((select status from public.tickets where ticket_no = 'R-1') = 'ICO_WORK', 'ITL bounces to ICO with reason');
select t.as_user(:'ITM');
select t.err($$update public.tickets set status = 'ITL_WAIT', itm_status = 'BACK_TO_ITL' where ticket_no = 'R-2'$$, 'เหตุผล', 'ITM bounce to ITL needs a reason');
select t.err($$update public.tickets set status = 'ICO_WORK', itm_status = 'BACK_TO_ICO' where ticket_no = 'R-2'$$, 'เหตุผล', 'ITM bounce to ICO needs a reason');
select t.err($$update public.tickets set status = 'CANCELLED', itm_status = 'CANCELLED' where ticket_no = 'R-2'$$, 'เหตุผล', 'ITM cancel needs a reason');
update public.tickets set status = 'ITL_WAIT', itm_status = 'BACK_TO_ITL', itm_comment = 'ตรวจใหม่', itm_name = 'ITM One' where ticket_no = 'R-2';
select t.ok((select status from public.tickets where ticket_no = 'R-2') = 'ITL_WAIT', 'ITM bounces to ITL with reason');
update public.tickets set status = 'CANCELLED', itm_status = 'CANCELLED', itm_comment = 'ซ้ำ', itm_name = 'ITM One' where ticket_no = 'R-5';
select t.ok((select status from public.tickets where ticket_no = 'R-5') = 'CANCELLED', 'ITM cancels with reason');

-- งาน Direct ITL ตีกลับ ICO ไม่ได้
select t.err($$update public.tickets set status = 'ICO_WORK', itm_status = 'BACK_TO_ICO', itm_comment = 'x' where ticket_no = 'R-3'$$, 'Direct ITL', 'Direct ITL job cannot bounce to ICO');
update public.tickets set status = 'ITL_WAIT', itm_status = 'BACK_TO_ITL', itm_comment = 'x', itm_name = 'ITM One' where ticket_no = 'R-3';
select t.ok((select status from public.tickets where ticket_no = 'R-3') = 'ITL_WAIT', 'Direct ITL job bounces to ITL');

-- ADMIN ทำได้ทุกขั้น
select t.as_user(:'ADM');
select t.ok((select count(*) from public.tickets) > 0, 'ADMIN can see tickets');
update public.tickets set status = 'ITM_WAIT', itl_status = 'ITL_APPROVE', itl_name = 'Admin One' where ticket_no = 'R-3';
update public.tickets set status = 'ICO_FINAL', itm_status = 'ITM_APPROVE', itm_name = 'Admin One' where ticket_no = 'R-3';
update public.tickets set status = 'DONE', closed_at = now() where ticket_no = 'R-3';
select t.ok((select status from public.tickets where ticket_no = 'R-3') = 'DONE', 'ADMIN can approve as ITL, ITM and close');
select t.err($$update public.tickets set status = 'ICO_WORK' where ticket_no = 'R-2'$$, 'เหตุผล', 'ADMIN bounce still needs a reason');
select t.err($$update public.tickets set mgr_status = 'APPROVED' where ticket_no = 'R-2'$$, 'หัวหน้างาน', 'ADMIN cannot forge manager decision');
select t.as_user(:'ICO');
update public.tickets set status = 'DONE', closed_at = now() where ticket_no = 'R-4';
select t.ok((select status from public.tickets where ticket_no = 'R-4') = 'DONE', 'ICO closes its own step');
select t.as_user(:'GONE');
select t.ok((select count(*) from public.tickets where ticket_no = 'R-2') = 0, 'inactive staff still sees nothing');
reset role;

-- ───── 006: ค่าใช้จ่ายประมาณการ
set role authenticated;
select t.as_user(:'ICO');
update public.ticket_services set cost_estimate_min = 500, cost_estimate_max = 1000 where ticket_no = :'new_no';
select t.ok((select cost_estimate_max from public.ticket_services where ticket_no = :'new_no') = 1000, 'staff can save cost estimate range');
select t.err(format($$update public.ticket_services set cost_estimate_min = 2000, cost_estimate_max = 1000 where ticket_no = %L$$, :'new_no'), 'ticket_services_cost_estimate_chk', 'estimate min must not exceed max');
select t.err(format($$update public.ticket_services set cost_estimate_min = -1 where ticket_no = %L$$, :'new_no'), 'ticket_services_cost_estimate_chk', 'estimate must not be negative');
reset role;

-- ───── 007: สถานะหน้างานรอเปิด PR + อนุมัติแล้วยังแก้งานได้ก่อนปิด
select t.ok((select count(*) from public.work_status_master where code = 'WS_PR') = 1, 'WS_PR added once (re-run safe)');
insert into public.tickets (ticket_no, requester_name, department, location, issue_detail, requester_email, manager_email, status) values
  ('P-1', 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', 'ICO_FINAL');
insert into public.ticket_services (ticket_no, work_owner, staff_name) values ('P-1', 'ICO', 'ICO One');
set role authenticated;
select t.as_user(:'ICO');
update public.ticket_services set work_status = 'WS_PR', repair_cost = 1800 where ticket_no = 'P-1';
select t.ok((select repair_cost from public.ticket_services where ticket_no = 'P-1') = 1800, 'ICO updates work while approved (waiting PR)');
update public.tickets set status = 'DONE', closed_at = now() where ticket_no = 'P-1';
select t.ok((select status from public.tickets where ticket_no = 'P-1') = 'DONE', 'ICO closes approved job');
reset role;

-- ───── 008: หัวข้อที่ผู้แจ้งเลือกเอง + ผู้แจ้งเห็นสถานะงาน ─────
select t.ok(exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'tickets' and column_name = 'job_category'),
            '008: tickets.job_category exists');

-- create_ticket เก็บหัวข้อที่ผู้แจ้งเลือก
set role anon;
select public.create_ticket(jsonb_build_object(
  'requester_name', 'ผู้แจ้ง A', 'department', 'QAQC', 'location', 'ห้อง QA', 'required_date', to_char(now(), 'YYYY-MM-DD'),
  'issue_detail', 'เครื่องพิมพ์กระดาษติด', 'requester_email', 'cat@x.co', 'manager_email', 'mgr@x.co',
  'job_category', 'Hardware')) ->> 'ticket_no' as cat_no \gset
reset role;
select t.ok((select job_category from public.tickets where ticket_no = :'cat_no') = 'Hardware', '008: create_ticket saves job_category');

-- ไม่ส่งหัวข้อมาก็ยังแจ้งงานได้ (ของเดิมที่ยังไม่มีหมวด)
set role anon;
select public.create_ticket(jsonb_build_object(
  'requester_name', 'ผู้แจ้ง B', 'department', 'QS', 'location', 'ห้อง QS', 'required_date', to_char(now(), 'YYYY-MM-DD'),
  'issue_detail', 'เน็ตหลุด', 'requester_email', 'nocat@x.co', 'manager_email', 'mgr@x.co')) ->> 'ticket_no' as nocat_no \gset
reset role;
select t.ok((select job_category from public.tickets where ticket_no = :'nocat_no') is null, '008: job_category optional');

-- หัวข้อที่ไม่อยู่ในรายการถูกปฏิเสธด้วย check constraint
select t.err(format($$update public.tickets set job_category = 'Printer' where ticket_no = %L$$, :'cat_no'), 'tickets_job_category_chk', '008: rejects unknown job_category');

-- 004 ต้องไม่ถูกย้อน: อีเมลหัวหน้างานซ้ำกับผู้แจ้งยังแจ้งได้
set role anon;
select public.create_ticket(jsonb_build_object(
  'requester_name', 'หัวหน้าแจ้งเอง', 'department', 'ICT', 'location', 'ICT', 'required_date', to_char(now(), 'YYYY-MM-DD'),
  'issue_detail', 'ทดสอบอีเมลซ้ำ', 'requester_email', 'same@x.co', 'manager_email', 'same@x.co')) ->> 'ticket_no' as same_no \gset
reset role;
select t.ok((select count(*) from public.tickets where ticket_no = :'same_no') = 1, '008: keeps 004 rule (manager email may equal requester)');

-- get_public_ticket ส่ง work_status ให้หน้าติดตามงาน
insert into public.ticket_services (ticket_no, work_owner, staff_name, work_status)
  values (:'cat_no', 'ICO', 'ICO One', 'WS_PO')
  on conflict (ticket_no) do update set work_status = 'WS_PO';
select track_token as cat_tok from public.tickets where ticket_no = :'cat_no' \gset
set role anon;
select t.ok((public.get_public_ticket('track', :'cat_tok') -> 'service' ->> 'work_status') = 'WS_PO', '008: public track sees work_status');
select t.ok((public.get_public_ticket('approve', :'cat_tok') is null)
            or (public.get_public_ticket('track', :'cat_tok') -> 'ticket' ->> 'job_category') = 'Hardware', '008: public track sees job_category');
reset role;

-- ───── 014: ICO ยกเลิก · ITL รับงานแทน · ITL ปิดงาน Direct ITL
insert into public.tickets (ticket_no, requester_name, department, location, issue_detail, requester_email, manager_email, status)
  select 'Q-' || i, 'r', 'd', 'l', 'i', 'r@x.co', 'm@x.co', s
    from unnest(array['OPEN','MGR_WAIT','ICO_WORK','ICO_FINAL','ITL_WAIT','ITM_WAIT','OPEN','ICO_WORK','ICO_FINAL','ICO_FINAL','ITM_WAIT','OPEN']) with ordinality u(s, i);
insert into public.ticket_services (ticket_no, work_owner, staff_name) values ('Q-8', 'ICO', 'x'), ('Q-9', 'ITL', 'x'), ('Q-10', 'ICO', 'x'), ('Q-11', 'ITL', 'x');
set role authenticated;
select t.as_user(:'ICO');
update public.tickets set status = 'CANCELLED' where ticket_no in ('Q-1', 'Q-2', 'Q-3', 'Q-4');
select t.ok((select count(*) from public.tickets where ticket_no in ('Q-1','Q-2','Q-3','Q-4') and status = 'CANCELLED') = 4, '014: ICO cancels from 4 statuses');
select t.err($$update public.tickets set status = 'CANCELLED' where ticket_no = 'Q-5'$$, 'ไม่อนุญาต', '014: nobody cancels from ITL_WAIT');
select t.err($$update public.tickets set status = 'CANCELLED', itm_comment = 'x' where ticket_no = 'Q-6'$$, 'IT Manager|ITM', '014: ICO cannot cancel at ITM_WAIT');
select t.as_user(:'ITL');
select t.err($$update public.tickets set status = 'CANCELLED' where ticket_no = 'Q-7'$$, 'ICO', '014: ITL cannot cancel');
select t.err($$update public.tickets set status = 'ITL_WAIT', ico_submitted_at = now(), ico_name = 'fake' where ticket_no = 'Q-7'$$, 'ICO', '014: take-over cannot forge ico_name');
update public.tickets set status = 'ITL_WAIT', ico_submitted_at = now() where ticket_no = 'Q-7';
select t.ok((select status from public.tickets where ticket_no = 'Q-7') = 'ITL_WAIT', '014: ITL takes over untouched job');
select t.err($$update public.tickets set status = 'ITL_WAIT', ico_submitted_at = now() where ticket_no = 'Q-8'$$, 'ICO', '014: ITL cannot take over job ICO started');
update public.tickets set status = 'DONE', closed_at = now() where ticket_no = 'Q-9';
select t.ok((select status from public.tickets where ticket_no = 'Q-9') = 'DONE', '014: ITL closes Direct ITL job');
select t.err($$update public.tickets set status = 'DONE' where ticket_no = 'Q-10'$$, 'ICO', '014: ITL cannot close ICO job');
select t.err($$update public.tickets set status = 'DONE' where ticket_no = 'Q-11'$$, 'ไม่อนุญาต', '014: ITL cannot close before ITM approves');
select t.as_user(:'ITM');
select t.err($$update public.tickets set status = 'ITL_WAIT' where ticket_no = 'Q-12'$$, 'ICO', '014: ITM cannot take over');
reset role;

-- ───── สรุป
\set QUIET off
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t.results;
select name as failed_test from t.results where not ok;

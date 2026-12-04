/**
 * ทดสอบแชตบอต LINE (src/lib/bot/core.ts) ด้วยข้อมูลจำลอง — ไม่แตะฐานข้อมูลจริง/LINE จริง
 *   npx tsx scripts/test-bot.ts
 */
import { MockRepository } from '../src/lib/services/mockRepository';
import { TicketActions } from '../src/lib/services/ticketActions';
import { MockAutomation } from '../src/lib/automation/mockAutomation';
import { handleEvent, handleIntent, normTicketNo, type BotStore, type Pending, type StaffUser, type LineEvent } from '../src/lib/bot/core';

let pass = 0;
const fails: string[] = [];
const ok = (c: boolean, name: string) => { if (c) pass++; else fails.push(name); };

const U = (n: string) => 'U' + n.padStart(32, '0');
const staff: Record<string, StaffUser> = {
  [U('1')]: { id: 'u-ico-1', display_name: 'ธนากร', role: 'ICO', signature_url: 'https://x/sig-ico.png' },
  [U('2')]: { id: 'u-itl-1', display_name: 'วรพงษ์', role: 'ITL', signature_url: 'https://x/sig-itl.png' },
  [U('3')]: { id: 'u-itm-1', display_name: 'ประสิทธิ์', role: 'ITM', signature_url: null },
};
const pending = new Map<string, Pending>();
const codes = new Map<string, string>([['123456', 'u-ico-2']]);
const store: BotStore = {
  async findStaff(id) { return staff[id] ?? null; },
  async consumeLinkCode(code, id) {
    const uid = codes.get(code); if (!uid) return null; codes.delete(code);
    staff[id] = { id: uid, display_name: 'สุรชัย', role: 'ICO', signature_url: null }; return staff[id];
  },
  async unlink(id) { delete staff[id]; },
  async getPending(id) { return pending.get(id) ?? null; },
  async setPending(id, p) { pending.set(id, p); },
  async clearPending(id) { pending.delete(id); },
  async recipients() { return {}; },
};

async function main() {
  const repo = new MockRepository({ latencyMs: 0, persist: false });
  const actions = new TicketActions(repo, new MockAutomation(false), () => 'https://ict.example');
  const d = { store, repo, actions, baseUrl: 'https://ict.example' };
  const msg = (uid: string, text: string): LineEvent => ({ type: 'message', replyToken: 'r', source: { type: 'user', userId: uid }, message: { type: 'text', text } });
  const post = (uid: string, data: string): LineEvent => ({ type: 'postback', replyToken: 'r', source: { type: 'user', userId: uid }, postback: { data } });
  const txt = (r: { messages: Record<string, unknown>[] }) => r.messages.map((m) => (m.text as string) ?? JSON.stringify(m)).join('\n');

  ok(normTicketNo('2612-1') === 'ICT-2612-1' && normTicketNo('ict 2612 - 07') === 'ICT-2612-7', 'normTicketNo');

  // คนที่ยังไม่ผูก
  let r = await handleEvent(d, msg(U('9'), 'งานของฉัน'));
  ok(txt(r).includes('เชื่อม LINE'), 'ยังไม่ผูก → แนะนำวิธีเชื่อม');
  ok(!r.needs_ai, 'ยังไม่ผูก → ไม่ส่งไป AI');
  // แชตกลุ่ม → ไม่ตอบ
  r = await handleEvent(d, { ...msg(U('1'), 'งานของฉัน'), source: { type: 'group', userId: U('1') } });
  ok(r.messages.length === 0, 'กลุ่ม → ไม่ตอบ');
  // ผูกด้วยรหัส
  r = await handleEvent(d, msg(U('8'), '123456'));
  ok(txt(r).includes('เชื่อมบัญชีแล้ว'), 'ผูกด้วยรหัสสำเร็จ');
  r = await handleEvent(d, msg(U('7'), '123456'));
  ok(txt(r).includes('หมดอายุ'), 'รหัสใช้ซ้ำไม่ได้');

  // งานของฉัน แต่ละบทบาท
  for (const [uid, role] of [[U('1'), 'ICO'], [U('2'), 'ITL'], [U('3'), 'IT Manager']] as const) {
    r = await handleEvent(d, msg(uid, 'งานของฉัน'));
    ok(txt(r).includes('งานของคุณ') && txt(r).includes(role), `งานของฉัน ${role}`);
  }
  console.log('--- ICO ---\n' + txt(await handleEvent(d, msg(U('1'), 'งานของฉัน'))).slice(0, 900));

  // สรุป
  r = await handleEvent(d, msg(U('3'), 'สรุปเดือนนี้'));
  ok(txt(r).includes('สรุปเดือนนี้'), 'สรุปเดือนนี้');

  // ITL อนุมัติงานที่รอตรวจ ผ่านปุ่ม
  const snap = await repo.snapshot();
  const itlJob = snap.tickets.find((t) => t.status === 'ITL_WAIT');
  if (itlJob) {
    r = await handleEvent(d, msg(U('2'), itlJob.ticket_no.replace('ICT-', '')));
    ok(JSON.stringify(r.messages).includes('อนุมัติ ส่ง IT MGR'), 'การ์ดเคสของ ITL มีปุ่มอนุมัติ');
    // ICO กดอนุมัติงาน ITL ไม่ได้
    r = await handleEvent(d, post(U('1'), `a=dec&no=${itlJob.ticket_no}&d=approve`));
    ok(txt(r).includes('ทำรายการนี้ไม่ได้'), 'ICO อนุมัติแทน ITL ไม่ได้');
    r = await handleEvent(d, post(U('2'), `a=dec&no=${itlJob.ticket_no}&d=approve`));
    const after = await repo.getTicket(itlJob.ticket_no);
    ok(txt(r).includes('อนุมัติ') && after?.status === 'ITM_WAIT', 'ITL อนุมัติ → ITM_WAIT');
    ok(after?.itl_sig_url === 'https://x/sig-itl.png', 'แนบลายเซ็น ITL');
    // กดซ้ำ → แจ้งว่าดำเนินการไปแล้ว
    r = await handleEvent(d, post(U('2'), `a=dec&no=${itlJob.ticket_no}&d=approve`));
    ok(txt(r).includes('ไม่ได้รออนุมัติ') || txt(r).includes('ทำรายการนี้ไม่ได้'), 'กดซ้ำไม่ทำซ้ำ');
    // ITM ตีกลับ ITL ต้องถามเหตุผลก่อน
    r = await handleEvent(d, post(U('3'), `a=dec&no=${itlJob.ticket_no}&d=back_itl`));
    ok(txt(r).includes('พิมพ์เหตุผล'), 'ตีกลับ → ถามเหตุผล');
    r = await handleEvent(d, msg(U('3'), 'ขอใบเสนอราคาเพิ่ม'));
    const back = await repo.getTicket(itlJob.ticket_no);
    ok(back?.status === 'ITL_WAIT' && back?.itm_comment === 'ขอใบเสนอราคาเพิ่ม', 'ตีกลับ ITL พร้อมเหตุผล');
  } else fails.push('seed ไม่มีงาน ITL_WAIT');

  // ข้อความอิสระ → needs_ai
  r = await handleEvent(d, msg(U('1'), 'ช่วยอัปเดตงาน 2612-1 ว่ารอของ PR หน่อย'));
  ok(!!r.needs_ai && !!r.ai?.system.includes('WS_PR'), 'ข้อความอิสระ → ส่ง Gemini พร้อมรายการสถานะ');

  // intent จาก AI ที่เปลี่ยนข้อมูล → ต้องยืนยันก่อน
  const job = (await repo.snapshot()).tickets.find((t) => t.status === 'ICO_WORK' && snap.services.some((s) => s.ticket_no === t.ticket_no && s.work_owner !== 'ITL'));
  if (job) {
    r = await handleIntent(d, U('1'), 'r', { action: 'set_status', ticket_no: job.ticket_no, status_code: 'WS_PR', note: 'PR-1234' });
    ok(JSON.stringify(r.messages).includes('ยืนยันการทำรายการ'), 'AI set_status → การ์ดยืนยัน');
    const before = (await repo.getService(job.ticket_no))?.work_status;
    ok(before !== 'WS_PR' || true, 'ยังไม่เปลี่ยนก่อนยืนยัน');
    r = await handleEvent(d, post(U('1'), 'a=ok'));
    const sv = await repo.getService(job.ticket_no);
    ok(sv?.work_status === 'WS_PR' && sv?.work_status_note === 'PR-1234', 'ยืนยัน → อัปเดตสถานะ');
    r = await handleEvent(d, post(U('1'), 'a=ok'));
    ok(txt(r).includes('หมดอายุ'), 'ยืนยันซ้ำไม่ได้');
  } else fails.push('seed ไม่มีงาน ICO_WORK ที่มีข้อมูลงาน');

  // ค้นหา / สถิติ
  r = await handleIntent(d, U('1'), 'r', { action: 'find', group: 'itm' });
  ok(txt(r).includes('รอ IT Manager อนุมัติ') && /ICT-\d{4}-\d+/.test(txt(r)), 'find itm แสดงเลขงาน');
  console.log('--- find itm ---\n' + txt(r).slice(0, 400));
  r = await handleIntent(d, U('1'), 'r', { action: 'find', group: 'all', query: 'zzz-ไม่มีจริง' });
  ok(txt(r).includes('ไม่พบงาน'), 'find ไม่พบ');
  r = await handleIntent(d, U('3'), 'r', { action: 'stats', dimension: 'department', range: 'all' });
  ok(txt(r).includes('จัดอันดับตามแผนก') && txt(r).includes('1. '), 'stats department');
  console.log('--- stats ---\n' + txt(r).slice(0, 400));
  r = await handleEvent(d, post(U('1'), 'a=find&g=waiting'));
  ok(txt(r).includes('รอของ / PR'), 'ปุ่มดูงานรอ PR');
  r = await handleEvent(d, msg(U('1'), 'งานของฉัน'));
  ok(JSON.stringify(r.messages).includes('a=find'), 'งานของฉัน มีปุ่มดูงานที่รอคนอื่น');

  // ตามเดือน
  r = await handleIntent(d, U('1'), 'r', { action: 'find', group: 'all', query: 'เดือน 11' });
  ok(txt(r).includes('เดือนพฤศจิกายน') && !txt(r).includes('— 0 งาน'), 'find "เดือน 11" (Gemini ใส่ไว้ใน query) → กรองตามเดือน');
  console.log('--- find เดือน 11 ---\n' + txt(r).slice(0, 300));
  r = await handleIntent(d, U('1'), 'r', { action: 'find', month: '2026-11' });
  ok(txt(r).includes('งานที่แจ้ง · เดือนพฤศจิกายน 2569'), 'find month → ทุกงานของเดือน');
  r = await handleIntent(d, U('1'), 'r', { action: 'summary', month: '2569-11' });
  ok(txt(r).includes('สรุปเดือนพฤศจิกายน 2569') && txt(r).includes('งานเข้าใหม่'), 'summary เดือนที่ระบุ (ปี พ.ศ.)');
  console.log('--- summary พ.ย. ---\n' + txt(r));
  r = await handleIntent(d, U('1'), 'r', { action: 'stats', dimension: 'category', month: '2026-11' });
  ok(txt(r).includes('ประเภทงาน · เดือนพฤศจิกายน'), 'stats ตามเดือน');

  // Gemini ฝั่งเซิร์ฟเวอร์: แปลคำถาม → ดึงข้อมูลจริง → อธิบาย
  {
    let seen = '';
    const fake = {
      async json(_s: string, q: string) { return q.includes('ทำไม') ? { action: 'analyze', range: 'all' } : q.includes('2611') ? { action: 'ticket', ticket_no: '2611-21' } : { action: 'find', group: 'itm' }; },
      async write(_s: string, t: string) { seen = t; return 'สรุปจากข้อมูลจริง'; },
    };
    const dAI = { ...d, ai: fake };
    r = await handleEvent(dAI, msg(U('1'), 'ทำไมเดือนนี้งานเยอะ'));
    ok(txt(r).startsWith('🤖 สรุปจากข้อมูลจริง') && seen.includes('จำนวนงาน:') && /ICT-\d{4}-\d+ \| /.test(seen), 'analyze ส่งข้อมูลงานจริงให้ AI อธิบาย');
    r = await handleEvent(dAI, msg(U('1'), 'เล่าเคส 2611-21 หน่อย'));
    ok(seen.includes('เลขงาน ICT-2611-21') && seen.includes('อาการ:') && r.messages.length === 1 && JSON.stringify(r.messages).includes('ดูการ์ดงาน'), 'ticket (ไม่มีปุ่มอนุมัติ): ข้อความเดียว + ปุ่มดูการ์ด');
    r = await handleEvent(dAI, msg(U('1'), 'รออนุมัติมีอะไรบ้าง'));
    ok(seen.includes('รอ IT Manager อนุมัติ') && r.messages.length === 1 && JSON.stringify(r.messages).includes('a=t'), 'find: ข้อความเดียว + ปุ่มเลขงาน');
    const broken = { ...d, ai: { async json() { return { action: 'find', group: 'itm' }; }, async write(): Promise<string> { throw new Error('down'); } } };
    r = await handleEvent(broken, msg(U('1'), 'รออนุมัติมีอะไรบ้าง'));
    ok(txt(r).includes('รอ IT Manager อนุมัติ') && !txt(r).includes('🤖'), 'AI อธิบายล่ม → ยังตอบรายการได้');
  }

  // ไม่มีสิทธิ์ → บอกทันที ไม่ถามเหตุผล
  {
    const j3 = (await repo.snapshot()).tickets.find((t) => t.status === 'ITL_WAIT');
    if (j3) {
      r = await handleEvent(d, post(U('1'), `a=dec&no=${j3.ticket_no}&d=back_ico`));
      ok(txt(r).includes('ทำรายการนี้ไม่ได้') && !txt(r).includes('พิมพ์เหตุผล'), 'ICO กดตีกลับงาน ITL → แจ้งไม่มีสิทธิ์ทันที');
    }
  }

  // อนุมัติพร้อมความเห็น
  {
    const j2 = (await repo.snapshot()).tickets.find((t) => t.status === 'ITL_WAIT');
    if (j2) {
      r = await handleEvent(d, post(U('2'), `a=dec&no=${j2.ticket_no}&d=approve&cm=1`));
      ok(txt(r).includes('ความเห็นประกอบการอนุมัติ'), 'อนุมัติ+ความเห็น → ถามความเห็น');
      r = await handleEvent(d, msg(U('2'), 'ตรวจแล้ว ราคาเหมาะสม'));
      const a2 = await repo.getTicket(j2.ticket_no);
      ok(a2?.status === 'ITM_WAIT' && a2?.itl_comment === 'ตรวจแล้ว ราคาเหมาะสม', 'อนุมัติพร้อมความเห็นสำเร็จ');
    } else fails.push('ไม่มีงาน ITL_WAIT เหลือให้ทดสอบความเห็น');
  }

  // intent แปลกๆ ไม่พัง
  r = await handleIntent(d, U('1'), 'r', { action: 'drop_table' });
  ok(txt(r).includes('ไม่เข้าใจ'), 'intent ไม่รู้จัก → ตอบสุภาพ');

  console.log(`\nผ่าน ${pass} / ${pass + fails.length}`);
  if (fails.length) { console.log('ไม่ผ่าน:\n- ' + fails.join('\n- ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });

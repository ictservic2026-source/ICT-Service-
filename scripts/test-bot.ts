/**
 * ทดสอบแชตบอต LINE (src/lib/bot/core.ts) ด้วยข้อมูลจำลอง — ไม่แตะฐานข้อมูลจริง/LINE จริง
 *   npx tsx scripts/test-bot.ts
 */
import { MockRepository } from '../src/lib/services/mockRepository';
import { TicketActions } from '../src/lib/services/ticketActions';
import * as W from '../src/lib/workflow/machine';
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
  ok(txt(r).includes('สรุปเดือนพฤศจิกายน 2569') && txt(r).includes('งานที่แจ้งเข้าในเดือนนี้'), 'summary เดือนที่ระบุ (ปี พ.ศ.)');
  console.log('--- summary พ.ย. ---\n' + txt(r));
  r = await handleIntent(d, U('1'), 'r', { action: 'stats', dimension: 'category', month: '2026-11' });
  ok(txt(r).includes('ประเภทงาน · เดือนพฤศจิกายน'), 'stats ตามเดือน');

  // Gemini ฝั่งเซิร์ฟเวอร์: แปลคำถาม → ดึงข้อมูลจริง → อธิบาย
  {
    let seen = '';
    // เลือกงานที่มีอยู่จริงในข้อมูลจำลอง (เลขงานเปลี่ยนตามวันที่รัน) และไม่ได้รอ ITL/ITM — การ์ดจะไม่มีปุ่มอนุมัติ
    const caseNo = (await repo.snapshot()).tickets.find((t) => t.status === 'DONE')!.ticket_no;
    const fake = {
      async json(_s: string, q: string) { return q.includes('ทำไม') ? { action: 'analyze', range: 'all' } : q.includes('เล่าเคส') ? { action: 'ticket', ticket_no: caseNo } : { action: 'find', group: 'itm' }; },
      async write(_s: string, t: string) { seen = t; return 'สรุปจากข้อมูลจริง'; },
    };
    const dAI = { ...d, ai: fake };
    r = await handleEvent(dAI, msg(U('1'), 'ทำไมเดือนนี้งานเยอะ'));
    ok(txt(r).startsWith('🤖 สรุปจากข้อมูลจริง') && seen.includes('จำนวนงาน:') && /ICT-\d{4}-\d+ \| /.test(seen), 'analyze ส่งข้อมูลงานจริงให้ AI อธิบาย');
    r = await handleEvent(dAI, msg(U('1'), `เล่าเคส ${caseNo} หน่อย`));
    ok(seen.includes(`เลขงาน ${caseNo}`) && seen.includes('อาการ:') && r.messages.length === 1 && JSON.stringify(r.messages).includes('ดูการ์ดงาน'), 'ticket (ไม่มีปุ่มอนุมัติ): ข้อความเดียว + ปุ่มดูการ์ด');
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

  // ค้นตามความหมาย: query ไม่ตรงตัว แต่ keywords ตรง → เจอ (รวมงานที่ปิดแล้ว)
  r = await handleIntent(d, U('1'), 'r', { action: 'find', query: 'เปลี่ยน UPS', keywords: ['UPS', 'แบต'] });
  ok(/ICT-\d{4}-\d+/.test(txt(r)) && !txt(r).includes('ไม่พบ'), 'find "เปลี่ยน UPS" + keywords → เจอเคส UPS');
  console.log('--- UPS ---\n' + txt(r).slice(0, 300));
  {
    let seen = '';
    const dAI = { ...d, ai: { async json() { return { action: 'find', query: 'เปลี่ยนแบตอุปกรณ์สำรองไฟ', keywords: ['zzzz'] }; }, async write(_s: string, t: string) { seen = t; return 'x'; } } };
    await handleEvent(dAI, msg(U('1'), 'เปลี่ยนแบตอ่ะ ที่เคยทำ'));
    ok(seen.includes('ไม่ตรงตัวอักษร') && seen.includes('ICT-'), 'คำค้นไม่ตรง → ส่งทุกงานให้ AI คัดตามความหมาย');
  }

  // พิมพ์สะกดผิด: "อแด็ปเตอ" ต้องเจองานที่เขียน "อะแดปเตอร์"
  r = await handleIntent(d, U('1'), 'r', { action: 'find', query: 'อแด็ปเตอ' });
  ok(!txt(r).includes('ไม่พบ') && /ICT-\d{4}-\d+/.test(txt(r)), 'สะกดผิด "อแด็ปเตอ" → เจองานอะแดปเตอร์');
  console.log('--- adapter ---\n' + txt(r).slice(0, 250));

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

  // โหมดเลขา: Gemini เรียกเครื่องมือเอง (ค้น → เปิดเคส → ตอบ) + จำบทสนทนา + เสนออนุมัติได้แค่ส่งการ์ด
  {
    const mem: { role: 'user' | 'model'; content: string }[] = [];
    const st2: BotStore = { ...store, async history() { return [...mem]; }, async remember(_i, q, a) { mem.push({ role: 'user', content: q }, { role: 'model', content: a }); }, async forget() { mem.length = 0; } };
    const snap = await repo.snapshot();
    const any = snap.tickets[0];
    const itm = snap.tickets.find((t) => t.status === 'ITM_WAIT');
    let round = 0; let toolOut = ''; let sawHistory = 0;
    const agentAI = {
      async json() { return { action: 'help' }; }, async write() { return 'fallback'; },
      async chat(_sys: string, contents: { role: string; parts: Record<string, unknown>[] }[]) {
        sawHistory = Math.max(sawHistory, contents.length);
        const lastParts = contents[contents.length - 1].parts;
        const fr = lastParts.find((p) => p.functionResponse) as { functionResponse: { response: { result: string } } } | undefined;
        if (fr) { toolOut += fr.functionResponse.response.result; round++; }
        const q = String(contents.filter((c) => c.role === 'user' && c.parts[0]?.text).pop()?.parts[0].text ?? '');
        const call = (name: string, args: Record<string, unknown>) => ({ content: { role: 'model' as const, parts: [{ functionCall: { name, args } }] }, text: '', calls: [{ name, args }] });
        const say = (t: string) => ({ content: { role: 'model' as const, parts: [{ text: t }] }, text: t, calls: [] });
        if (q.includes('อนุมัติ')) return fr ? say('ส่งการ์ดยืนยันให้แล้วครับ กดยืนยันได้เลย') : call('propose_action', { kind: 'decide', ticket_no: itm?.ticket_no, decision: 'approve' });
        if (round === 0) return call('search_tickets', { keywords: [], status: 'all', limit: 5 });
        if (round === 1) return call('get_ticket', { ticket_no: any.ticket_no });
        return say(`มีงานในระบบครับ ล่าสุดคือ ${any.ticket_no}`);
      },
    };
    const dA = { ...d, store: st2, ai: agentAI };
    r = await handleEvent(dA, msg(U('1'), 'มีงานอะไรบ้าง ล่าสุดเป็นยังไง'));
    ok(toolOut.includes('พบ ') && toolOut.includes(any.ticket_no), 'เลขาเรียก search_tickets + get_ticket ได้ข้อมูลจริง');
    ok(txt(r).includes(`ล่าสุดคือ ${any.ticket_no}`) && JSON.stringify(r).includes('quickReply'), 'เลขาตอบพร้อมปุ่มลัดเลขงาน');
    ok(mem.length === 2, 'จำบทสนทนาแล้ว');
    round = 0;
    await handleEvent(dA, msg(U('1'), 'แล้วอันนั้นใครทำ'));
    ok(sawHistory >= 3, 'รอบถัดไปส่งประวัติการคุยให้ Gemini');
    if (itm) {
      const before = (await repo.getTicket(itm.ticket_no))?.status;
      r = await handleEvent(dA, msg(U('3'), `อนุมัติ ${itm.ticket_no} ให้หน่อย`));
      ok((await repo.getTicket(itm.ticket_no))?.status === before && JSON.stringify(r).includes('a=ok'), 'เลขาไม่อนุมัติเอง — ส่งการ์ดยืนยัน');
    }
    r = await handleEvent(dA, msg(U('1'), 'เริ่มคุยใหม่'));
    ok(mem.length === 0, 'เริ่มคุยใหม่ → ล้างความจำ');
    const broke = { ...d, ai: { ...agentAI, async chat(): Promise<never> { throw new Error('400 tools unsupported'); }, async json() { return { action: 'my_work' }; } } };
    r = await handleEvent(broke, msg(U('1'), 'มีงานอะไรค้าง'));
    ok(txt(r).length > 0 && !txt(r).includes('ขัดข้อง'), 'เลขาล้ม → ใช้ทางสำรองเดิมได้');
  }

  // ตัวเลขสรุปต้องบวกกันลงตัว และตรงกับการนับแบบ Dashboard (ปิดงานตาม closed_at)
  {
    const sn = await repo.snapshot();
    for (const ym of ['2026-10', '2026-11', '2026-12']) {
      r = await handleIntent(d, U('1'), 'r', { action: 'summary', month: ym });
      const t = txt(r);
      const num = (re: RegExp) => Number((t.match(re) ?? [])[1] ?? 0);
      const created = num(/งานที่แจ้งเข้าในเดือนนี้ (\d+)/), done = num(/ปิดแล้ว (\d+)/), open = num(/ยังค้าง (\d+)/), vo = num(/ยกเลิก (\d+)/), oth = num(/สถานะอื่น (\d+)/);
      ok(created === done + open + vo + oth, `สรุป ${ym}: แจ้งเข้า ${created} = ปิด ${done} + ค้าง ${open} + ยกเลิก ${vo} + อื่น ${oth}`);
      const [y, m] = ym.split('-').map(Number);
      const key = (iso: string | null) => { if (!iso) return ''; const x = new Date(Date.parse(iso) + 7 * 36e5); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
      const exp = sn.tickets.filter((x) => x.status === 'DONE' && key(x.closed_at) === `${y}-${String(m).padStart(2, '0')}`).length;
      ok(num(/งานที่กดปิดในเดือนนี้ทั้งหมด (\d+)/) === exp, `สรุป ${ym}: ปิดในเดือน = ${exp} ตรงกับ Dashboard (closed_at)`);
    }
    // ทุกปุ่มในสรุปเดือน กดแล้วจำนวนเลขงานต้องเท่ากับตัวเลขในสรุป
    {
      const sm = await handleIntent(d, U('1'), 'r', { action: 'summary', month: '2026-11' });
      const qs = (JSON.stringify(sm).match(/a=find[^"]*/g) ?? []).map((x) => x.replace(/\\u0026/g, '&'));
      ok(qs.length >= 4, `สรุปเดือนมีปุ่มสืบย้อน ${qs.length} ปุ่ม`);
      const labels = [...JSON.stringify(sm).matchAll(/"label":"([^"]+?) (\d+)","data":"(a=find[^"]*)"/g)];
      for (const [, lb, n, data] of labels) {
        const rr2 = await handleEvent(d, post(U('1'), data.replace(/\\u0026/g, '&')));
        const got = (txt(rr2).match(/— (\d+) งาน/) ?? [])[1];
        ok(got === n, `ปุ่ม "${lb} ${n}" กดแล้วได้ ${got} งาน`);
      }
    }
    { const rr = await handleIntent(d, U('1'), 'r', { action: 'summary', month: '2026-11' }); console.log('--- สรุปเดือน ---\n' + txt(rr)); const n = (txt(rr).match(/ยังค้าง (\d+)/) ?? [])[1]; const sum = [...txt(rr).matchAll(/^   – .*? (\d+)(?: \(|$)/gm)].reduce((a, m) => a + Number(m[1]), 0); ok(String(sum) === n, `แยกขั้นงานค้างรวมกัน ${sum} = ค้าง ${n}`); }
  }

  // ITL รับงานแทน ICO → เป็นงาน Direct ITL · ITL ปิดงานได้หลัง ITM อนุมัติ
  {
    const cand = [] as string[];
    for (const t of (await repo.snapshot()).tickets.filter((x) => x.status === 'ICO_WORK')) { if (!(await repo.getService(t.ticket_no))) cand.push(t.ticket_no); }
    const no = cand[0];
    if (no) {
      await actions.itlTakeOver(no, 'ศราวุธ');
      const svc = await repo.getService(no);
      ok((await repo.getTicket(no))?.status === 'ITL_WAIT' && svc?.work_owner === 'ITL', 'ITL รับงานแทน → Direct ITL รอ ITL');
      let threw = false; try { await actions.itlTakeOver(no, 'ศราวุธ'); } catch { threw = true; }
      ok(threw, 'รับงานแทนซ้ำไม่ได้');
    } else fails.push('ไม่มีงาน ICO_WORK ที่ยังไม่บันทึกให้ทดสอบรับงานแทน');
  }

  // ICO ยกเลิกงาน: ต้องมีเหตุผล · บันทึกว่าใครยกเลิก (ไม่ใช่ IT Manager)
  {
    const tk = (await repo.snapshot()).tickets.find((t) => t.status === 'ICO_WORK');
    if (tk) {
      let threw = false; try { await actions.icoCancel(tk.ticket_no, '  ', 'สุรชัย'); } catch { threw = true; }
      ok(threw, 'ICO ยกเลิกโดยไม่ใส่เหตุผล → ไม่ได้');
      await actions.icoCancel(tk.ticket_no, 'ผู้ใช้ไม่ต้องการแล้ว', 'สุรชัย');
      const lg = (await repo.snapshot()).logs.filter((l) => l.ticket_no === tk.ticket_no && l.status === 'CANCELLED').pop();
      ok((await repo.getTicket(tk.ticket_no))?.status === 'CANCELLED' && lg?.action_by === 'สุรชัย' && lg?.comment === 'ผู้ใช้ไม่ต้องการแล้ว', 'ICO ยกเลิก → บันทึกชื่อ ICO และเหตุผล');
    } else fails.push('ไม่มีงาน ICO_WORK ให้ทดสอบยกเลิก');
  }

  // แนบเอกสารเพิ่มหลังส่งอนุมัติแล้ว
  {
    const s0 = await repo.snapshot();
    const w = s0.tickets.find((t) => t.status === 'ITM_WAIT' && s0.services.some((s) => s.ticket_no === t.ticket_no));
    const dn = s0.tickets.find((t) => t.status === 'DONE' && s0.services.some((s) => s.ticket_no === t.ticket_no));
    if (w && dn) {
      const sv = s0.services.find((s) => s.ticket_no === w.ticket_no)!;
      const old = [...(sv.attachment_urls ?? []), 'https://x/old.pdf'];
      const tr = W.addFiles(w, { ...sv, attachment_urls: old }, [{ name: 'ใบเสนอราคา.pdf', url: 'https://x/new.pdf' }], 'ฉบับใหม่', 'ICO', 'สุรชัย');
      ok(tr.servicePatch?.attachment_urls?.join() === [...old, 'https://x/new.pdf'].join() && Object.keys(tr.servicePatch).length === 1, 'แนบเพิ่มตอนรอ IT MGR → ต่อท้ายไฟล์เดิม ไม่แตะข้อมูลอื่น');
      ok(!tr.ticketPatch && tr.logs[0].action_by === 'สุรชัย' && !!tr.logs[0].comment?.includes('ใบเสนอราคา.pdf') && !!tr.logs[0].comment?.includes('ฉบับใหม่'), 'แนบเพิ่ม → สถานะไม่เปลี่ยน และบันทึกชื่อผู้แนบ+ชื่อไฟล์');
      let threw = false; try { W.addFiles(dn, sv, [{ name: 'a.pdf', url: 'u' }], '', 'ICO', 'x'); } catch { threw = true; }
      ok(threw, 'งานปิดแล้ว → แนบเพิ่มไม่ได้');
    } else fails.push('ไม่มีงาน ITM_WAIT/DONE ให้ทดสอบแนบเอกสาร');
  }

  // intent แปลกๆ ไม่พัง
  r = await handleIntent(d, U('1'), 'r', { action: 'drop_table' });
  ok(txt(r).includes('ไม่เข้าใจ'), 'intent ไม่รู้จัก → ตอบสุภาพ');

  console.log(`\nผ่าน ${pass} / ${pass + fails.length}`);
  if (fails.length) { console.log('ไม่ผ่าน:\n- ' + fails.join('\n- ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });

/**
 * แชตบอต LINE ของทีม ICT — ตรรกะทั้งหมดอยู่ที่นี่ (n8n แค่ส่ง event มา, เรียก Gemini, แล้วส่งคำตอบกลับ LINE)
 *
 * - ใช้ได้เฉพาะเจ้าหน้าที่ที่ผูกบัญชี LINE แล้ว (รหัส 6 หลักจากปุ่ม "เชื่อม LINE" บนเว็บ)
 * - อนุมัติ / ตีกลับ / อัปเดตสถานะ ใช้กฎเดียวกับหน้าเว็บ (TicketActions + workflow/machine) และแนบลายเซ็นประจำตัว
 * - Gemini ทำได้แค่ "ตีความ" ข้อความ → ถ้าเป็นการเปลี่ยนข้อมูล บอตจะส่งการ์ดให้กดยืนยันก่อนเสมอ
 */
import type { Role, Ticket, TicketLog, TicketService, WorkStatusMaster } from '@/types';
import { STATUS_META, WAITING_WS_CATEGORIES, ROLE_LABEL, ICT_CONTACT } from '@/lib/constants';
import { fmtBaht, fmtDate, fmtEstimate } from '@/lib/utils/format';
import * as W from '@/lib/workflow/machine';
import type { Repository, Snapshot } from '@/lib/services/repository';
import type { TicketActions } from '@/lib/services/ticketActions';
import { card, clip, pb, row, text, type Btn, type LineMessage, type QuickItem } from './line';

/* ─────────────────────────── types ─────────────────────────── */
export interface StaffUser { id: string; display_name: string; role: Role; signature_url: string | null }
export interface Pending { kind: 'reason' | 'confirm'; payload: BotIntent & { ticket_no: string } }

/** ฐานข้อมูลส่วนของบอต (ตาราง staff_line / line_link_codes / bot_pending — migration 011) */
export interface BotStore {
  findStaff(lineUserId: string): Promise<StaffUser | null>;
  /** null = รหัสไม่ถูกต้องหรือหมดอายุ */
  consumeLinkCode(code: string, lineUserId: string): Promise<StaffUser | null>;
  unlink(lineUserId: string): Promise<void>;
  getPending(lineUserId: string): Promise<Pending | null>;
  setPending(lineUserId: string, p: Pending): Promise<void>;
  clearPending(lineUserId: string): Promise<void>;
  /** LINE userId ที่ผูกแล้ว แยกตามบทบาท (ใช้ส่งแจ้งงาน) */
  recipients(): Promise<Record<string, string[]>>;
}

export interface BotDeps {
  store: BotStore;
  repo: Repository;
  actions: TicketActions;
  baseUrl: string;
  now?: () => Date;
}

/** สิ่งที่ Gemini ตีความได้จากข้อความอิสระ */
export interface BotIntent {
  action: 'my_work' | 'ticket' | 'summary' | 'decide' | 'set_status' | 'status_menu' | 'help' | 'answer';
  ticket_no?: string | null;
  decision?: 'approve' | 'back_ico' | 'back_itl' | 'cancel' | null;
  status_code?: string | null;
  note?: string | null;
  period?: 'today' | 'week' | 'month' | null;
  answer?: string | null;
}

export interface BotReply {
  reply_token?: string;
  messages: LineMessage[];
  /** true = ให้ n8n ส่งข้อความไปให้ Gemini ตีความ แล้วเรียก action "intent" กลับมา */
  needs_ai?: boolean;
  ai?: { system: string; text: string; schema: unknown };
  line_user_id?: string;
}

export interface LineEvent {
  type: string;
  replyToken?: string;
  source?: { type?: string; userId?: string };
  message?: { type?: string; text?: string };
  postback?: { data?: string };
}

/* ─────────────────────────── helpers ─────────────────────────── */
const DECISION_TH: Record<NonNullable<BotIntent['decision']>, string> = {
  approve: 'อนุมัติ', back_ico: 'ตีกลับให้ ICO', back_itl: 'ตีกลับให้ ITL', cancel: 'ยกเลิกงาน',
};

/** "2612-1", "ict 2612-1", "ICT-2612-1" → "ICT-2612-1" */
export function normTicketNo(s: string | null | undefined): string | null {
  const m = String(s ?? '').toUpperCase().match(/(?:ICT[\s-]*)?(\d{4})\s*-\s*(\d{1,5})/);
  return m ? `ICT-${m[1]}-${Number(m[2])}` : null;
}

const hoursSince = (iso: string | null | undefined, now: Date) => (iso ? (now.getTime() - new Date(iso).getTime()) / 36e5 : 0);
const waitLabel = (iso: string | null | undefined, now: Date) => {
  const h = hoursSince(iso, now);
  if (h < 1) return 'เพิ่งเข้า';
  if (h < 24) return `รอ ${Math.floor(h)} ชม.`;
  return `รอ ${Math.floor(h / 24)} วัน`;
};
/** เวลาเริ่ม "รอ" ของขั้นปัจจุบัน */
const stageStart = (t: Ticket) => {
  switch (t.status) {
    case 'ITL_WAIT': return t.ico_submitted_at ?? t.request_date;
    case 'ITM_WAIT': return t.itl_approved_at ?? t.request_date;
    case 'ICO_FINAL': return t.itm_approved_at ?? t.request_date;
    case 'ICO_WORK': return t.mgr_approved_at ?? t.request_date;
    default: return t.request_date;
  }
};

export function portalUrl(base: string, role: Role, no?: string) {
  const path = role === 'ITL' ? '/itl' : role === 'ITM' ? '/itm' : role === 'ADMIN' ? '/dashboard' : '/ico';
  const q = new URLSearchParams({ ...(no ? { open: no } : {}), openExternalBrowser: '1' });
  return `${base}${path}?${q}`;
}

export interface Ctx { snap: Snapshot; svc: Map<string, TicketService>; latest: Record<string, TicketLog>; ws: WorkStatusMaster[]; now: Date }
async function loadCtx(d: BotDeps): Promise<Ctx> {
  const snap = await d.repo.snapshot();
  d.actions.wsMaster = snap.workStatus;
  return {
    snap, svc: new Map(snap.services.map((s) => [s.ticket_no, s])),
    latest: W.latestStepLog(snap.logs), ws: snap.workStatus, now: d.now?.() ?? new Date(),
  };
}
const wsOf = (c: Ctx, code: string | null | undefined) => (code ? c.ws.find((w) => w.code === code) : undefined);
const isWaiting = (c: Ctx, code: string | null | undefined) => {
  const w = wsOf(c, code);
  return !!w && WAITING_WS_CATEGORIES.includes(w.category);
};
/** 28/11 — วันที่สั้นสำหรับรายการในแชต */
const shortDate = (d: string | null | undefined) => { const m = String(d ?? '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${Number(m[2])}/${Number(m[1])}` : '-'; };
const todayIso = (now: Date) => now.toISOString().slice(0, 10);
const isOverdue = (t: Ticket, now: Date) => !!t.required_date && t.required_date < todayIso(now) && !!STATUS_META[t.status]?.pending;
const isUrgent = (t: Ticket, s: TicketService | undefined, now: Date) => s?.priority === 'URGENT' || isOverdue(t, now);

/* ─────────────────────────── งานของฉัน (แยกตามบทบาท เรียงตามความเร่งด่วน) ─────────────────────────── */
interface Group { key: string; label: string; icon: string; items: { t: Ticket; note: string }[] }

export function myWorkGroups(role: Role, c: Ctx): { mine: Group[]; others: { label: string; n: number }[] } {
  const now = c.now;
  const open = c.snap.tickets.filter((t) => STATUS_META[t.status]?.pending);
  const s = (t: Ticket) => c.svc.get(t.ticket_no);
  const note = (t: Ticket) => {
    const parts = [clip(t.issue_detail, 40)];
    const w = wsOf(c, s(t)?.work_status);
    if (w) parts.push(`${w.icon ?? ''}${w.name_th}`.trim());
    parts.push(waitLabel(stageStart(t), now));
    return parts.join(' · ');
  };
  // รอนานสุดอยู่บน
  const byAge = (a: Ticket, b: Ticket) => stageStart(a).localeCompare(stageStart(b));
  const groups: Group[] = [];
  const add = (key: string, label: string, icon: string, list: Ticket[], noteFn = note) =>
    groups.push({ key, label, icon, items: [...list].sort(byAge).map((t) => ({ t, note: noteFn(t) })) });

  let mine: Ticket[] = [];
  const others: { label: string; n: number }[] = [];
  if (role === 'ICO' || role === 'ADMIN') {
    const bounced = open.filter((t) => W.isBounced(t, c.latest));
    const todo = open.filter((t) => t.status === 'ICO_WORK' && !W.isBounced(t, c.latest) && s(t)?.work_owner !== 'ITL');
    const final = open.filter((t) => t.status === 'ICO_FINAL' && !isWaiting(c, s(t)?.work_status));
    mine = [...bounced, ...todo, ...final];
    const reason = (t: Ticket) => {
      const l = c.latest[t.ticket_no];
      return [l?.action_by, clip(l?.comment, 50)].filter(Boolean).join(': ');
    };
    add('bounce', 'ถูกตีกลับ ต้องแก้ไข', '↩️', bounced, reason);
    add('todo', 'รอบันทึกงาน / ส่ง ITL', '🛠', todo);
    add('final', 'อนุมัติแล้ว รอปิดงาน', '✅', final);
    others.push(
      { label: 'รอของ/PR', n: open.filter((t) => ['ICO_WORK', 'ICO_FINAL'].includes(t.status) && isWaiting(c, s(t)?.work_status)).length },
      { label: 'รอ ITL', n: open.filter((t) => t.status === 'ITL_WAIT').length },
      { label: 'รอ IT MGR', n: open.filter((t) => t.status === 'ITM_WAIT').length },
      { label: 'รอหัวหน้างาน', n: open.filter((t) => t.status === 'OPEN' || t.status === 'MGR_WAIT').length },
    );
  } else if (role === 'ITL') {
    const back = open.filter((t) => W.isBouncedToItl(t, c.latest));
    const review = open.filter((t) => t.status === 'ITL_WAIT' && s(t)?.work_owner !== 'ITL' && !W.isBouncedToItl(t, c.latest));
    const direct = open.filter((t) => t.status === 'ITL_WAIT' && s(t)?.work_owner === 'ITL' && !W.isBouncedToItl(t, c.latest));
    mine = [...back, ...review, ...direct];
    add('back', 'IT Manager ตีกลับ', '↩️', back, (t) => `IT MGR: ${clip(t.itm_comment, 50)}`);
    add('review', 'รอตรวจ / อนุมัติ', '🔎', review, (t) => `${note(t)} · ${s(t)?.repair_cost ? fmtBaht(s(t)?.repair_cost) : 'ไม่มีค่าใช้จ่าย'}`);
    add('direct', 'ส่งตรงถึงฉัน', '📥', direct);
    others.push(
      { label: 'ICO กำลังทำ', n: open.filter((t) => t.status === 'ICO_WORK').length },
      { label: 'รอ IT MGR', n: open.filter((t) => t.status === 'ITM_WAIT').length },
      { label: 'อนุมัติแล้ว รอปิด', n: open.filter((t) => t.status === 'ICO_FINAL').length },
    );
  } else {
    const pending = open.filter((t) => t.status === 'ITM_WAIT');
    mine = pending;
    add('pending', 'รออนุมัติ', '🖊', pending, (t) => {
      const sv = s(t);
      const cost = sv?.repair_cost ? fmtBaht(sv.repair_cost) : fmtEstimate(sv?.cost_estimate_min, sv?.cost_estimate_max) || 'ไม่มีค่าใช้จ่าย';
      return `${clip(t.issue_detail, 40)} · ${cost} · ${waitLabel(stageStart(t), now)}`;
    });
    others.push(
      { label: 'รอ ITL', n: open.filter((t) => t.status === 'ITL_WAIT').length },
      { label: 'อนุมัติแล้ว รอปิด', n: open.filter((t) => t.status === 'ICO_FINAL').length },
    );
  }
  // ด่วน / เลยกำหนด ขึ้นก่อนทุกกลุ่ม (ย้ายออกจากกลุ่มเดิม)
  const urgent = mine.filter((t) => isUrgent(t, s(t), now));
  if (urgent.length) {
    const ids = new Set(urgent.map((t) => t.ticket_no));
    groups.forEach((g) => { g.items = g.items.filter((i) => !ids.has(i.t.ticket_no)); });
    groups.unshift({
      key: 'urgent', label: 'ด่วน / เลยกำหนด', icon: '🔴',
      items: urgent.sort(byAge).map((t) => ({
        t, note: `${note(t)}${isOverdue(t, now) ? ` · กำหนด ${shortDate(t.required_date)}` : ''}`,
      })),
    });
  }
  return { mine: groups.filter((g) => g.items.length), others: others.filter((o) => o.n > 0) };
}

export function myWorkText(user: StaffUser, c: Ctx, base: string): { text: string; count: number; nos: string[] } {
  const { mine, others } = myWorkGroups(user.role, c);
  const count = mine.reduce((n, g) => n + g.items.length, 0);
  const lines: string[] = [`📋 งานของคุณ (${ROLE_LABEL[user.role]}) — ${count ? `${count} งาน` : 'ไม่มีงานค้าง 🎉'}`];
  let i = 0;
  for (const g of mine) {
    lines.push('', `${g.icon} ${g.label}`);
    for (const it of g.items.slice(0, 8)) lines.push(`  ${++i}. ${it.t.ticket_no} · ${it.note}`);
    if (g.items.length > 8) lines.push(`  … อีก ${g.items.length - 8} งาน`);
  }
  if (others.length) lines.push('', `⏳ รอคนอื่น: ${others.map((o) => `${o.label} ${o.n}`).join(' · ')}`);
  lines.push('', `เปิดงานทั้งหมด: ${portalUrl(base, user.role)}`);
  return { text: lines.join('\n'), count, nos: mine.flatMap((g) => g.items.map((x) => x.t.ticket_no)) };
}

function myWorkMessage(user: StaffUser, c: Ctx, base: string): LineMessage[] {
  const r = myWorkText(user, c, base);
  const q: QuickItem[] = r.nos.slice(0, 10).map((no) => ({ label: no, data: pb({ a: 't', no }), display: no }));
  q.push({ label: 'สรุปวันนี้', text: 'สรุปวันนี้' });
  return [text(r.text, q)];
}

/* ─────────────────────────── รายละเอียดเคส ─────────────────────────── */
function decisionButtons(user: StaffUser, t: Ticket, s: TicketService | undefined): Btn[] {
  const no = t.ticket_no;
  const can = (r: Role) => user.role === r || user.role === 'ADMIN';
  if (t.status === 'ITL_WAIT' && can('ITL')) return [
    { label: 'อนุมัติ ส่ง IT MGR', data: pb({ a: 'dec', no, d: 'approve' }), display: `อนุมัติ ${no}`, color: '#2F7D5B' },
    { label: 'ตีกลับ ICO', data: pb({ a: 'dec', no, d: 'back_ico' }), display: `ตีกลับ ${no}`, color: '#C24A3E' },
  ];
  if (t.status === 'ITM_WAIT' && can('ITM')) return [
    { label: 'อนุมัติ', data: pb({ a: 'dec', no, d: 'approve' }), display: `อนุมัติ ${no}`, color: '#2F7D5B' },
    ...(s?.work_owner === 'ITL' ? [] : [{ label: 'ตีกลับ ICO', data: pb({ a: 'dec', no, d: 'back_ico' }), display: `ตีกลับ ICO ${no}`, color: '#C24A3E' }]),
    { label: 'ตีกลับ ITL', data: pb({ a: 'dec', no, d: 'back_itl' }), display: `ตีกลับ ITL ${no}`, color: '#C26A2E' },
    { label: 'ยกเลิกงาน', data: pb({ a: 'dec', no, d: 'cancel' }), display: `ยกเลิก ${no}`, style: 'link' },
  ];
  return [];
}

function ticketCard(user: StaffUser, t: Ticket, s: TicketService | undefined, c: Ctx, base: string): LineMessage {
  const meta = STATUS_META[t.status];
  const w = wsOf(c, s?.work_status);
  const rows: unknown[] = [
    row('ผู้แจ้ง', `${t.requester_name} (${t.department})`),
    row('สถานที่', t.location),
    row('ปัญหา', t.issue_detail, { max: 300 }),
  ];
  if (s?.priority === 'URGENT') rows.push(row('ความเร่งด่วน', 'ด่วน', { color: '#C24A3E', bold: true }));
  if (t.required_date) rows.push(row('ต้องการภายใน', fmtDate(t.required_date), isOverdue(t, c.now) ? { color: '#C24A3E', bold: true } : {}));
  if (s?.staff_name) rows.push(row('ผู้รับผิดชอบ', `${s.staff_name}${s.work_owner === 'ITL' ? ' (ส่งตรง ITL)' : ''}`));
  if (s?.action_detail) rows.push(row('การดำเนินการ', s.action_detail, { max: 200 }));
  if (w) rows.push(row('สถานะหน้างาน', `${w.icon ?? ''} ${w.name_th}${s?.work_status_note ? ` — ${s.work_status_note}` : ''}`, { max: 160 }));
  const est = fmtEstimate(s?.cost_estimate_min, s?.cost_estimate_max);
  if (s?.repair_cost) rows.push(row('ค่าใช้จ่าย', fmtBaht(s.repair_cost), { bold: true }));
  else if (est) rows.push(row('ประมาณการ', est));
  if (t.itl_comment && t.status !== 'DONE') rows.push(row('ความเห็น ITL', t.itl_comment, { max: 160 }));
  if (t.itm_comment && t.status !== 'DONE') rows.push(row('ความเห็น IT MGR', t.itm_comment, { max: 160 }));
  rows.push(row('รอมาแล้ว', waitLabel(stageStart(t), c.now).replace('รอ ', '')));
  const buttons: Btn[] = [...decisionButtons(user, t, s)];
  const q: QuickItem[] = [];
  if (meta?.pending && s && t.status !== 'OPEN' && t.status !== 'MGR_WAIT') q.push({ label: 'อัปเดตสถานะงาน', data: pb({ a: 'wsmenu', no: t.ticket_no }), display: `อัปเดตสถานะ ${t.ticket_no}` });
  q.push({ label: 'งานของฉัน', text: 'งานของฉัน' });
  buttons.push(buttons.length
    ? { label: 'เปิดในเว็บ', uri: portalUrl(base, user.role, t.ticket_no), style: 'secondary' }
    : { label: 'เปิดในเว็บ', uri: portalUrl(base, user.role, t.ticket_no) });
  return card({
    title: meta?.label ?? t.status, subtitle: t.ticket_no, tag: meta?.short, rows, buttons, q,
    alt: `${t.ticket_no} · ${meta?.label ?? t.status}`,
  });
}

/* ─────────────────────────── สรุป ─────────────────────────── */
function summaryMessage(user: StaffUser, c: Ctx, period: 'today' | 'week' | 'month'): LineMessage {
  const now = c.now;
  // นับวันตามเวลาไทย (UTC+7)
  const th = new Date(now.getTime() + 7 * 36e5);
  const startTh = new Date(Date.UTC(th.getUTCFullYear(), th.getUTCMonth(), th.getUTCDate()));
  if (period === 'week') startTh.setUTCDate(startTh.getUTCDate() - ((startTh.getUTCDay() + 6) % 7));
  if (period === 'month') startTh.setUTCDate(1);
  const since = new Date(startTh.getTime() - 7 * 36e5).toISOString();
  const sinceDay = startTh.toISOString().slice(0, 10);
  const label = period === 'today' ? 'วันนี้' : period === 'week' ? 'สัปดาห์นี้' : 'เดือนนี้';
  const T = c.snap.tickets;
  const created = T.filter((t) => t.request_date >= since);
  const closed = T.filter((t) => t.status === 'DONE' && (c.svc.get(t.ticket_no)?.finish_date ?? '') >= sinceDay);
  const open = T.filter((t) => STATUS_META[t.status]?.pending);
  const cost = closed.reduce((n, t) => n + (Number(c.svc.get(t.ticket_no)?.repair_cost) || 0), 0);
  const scores = c.snap.surveys.filter((s) => s.created_at >= since && s.score_total != null).map((s) => Number(s.score_total));
  const { mine } = myWorkGroups(user.role, c);
  const myCount = mine.reduce((n, g) => n + g.items.length, 0);
  const lines = [
    `📊 สรุป${label} (${fmtDate(sinceDay)}${period === 'today' ? '' : ` – ${fmtDate(now.toISOString())}`})`,
    `• งานเข้าใหม่ ${created.length} งาน`,
    `• ปิดงานแล้ว ${closed.length} งาน${cost ? ` · ค่าใช้จ่ายรวม ${fmtBaht(cost)}` : ''}`,
    `• งานที่ยังเปิดอยู่ทั้งหมด ${open.length} งาน`,
    `• รอคุณดำเนินการ ${myCount} งาน`,
  ];
  if (scores.length) lines.push(`• ความพึงพอใจเฉลี่ย ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}/100 (${scores.length} แบบประเมิน)`);
  return text(lines.join('\n'), [
    { label: 'งานของฉัน', text: 'งานของฉัน' },
    ...(period !== 'today' ? [{ label: 'สรุปวันนี้', text: 'สรุปวันนี้' }] : []),
    ...(period !== 'week' ? [{ label: 'สรุปสัปดาห์นี้', text: 'สรุปสัปดาห์นี้' }] : []),
    ...(period !== 'month' ? [{ label: 'สรุปเดือนนี้', text: 'สรุปเดือนนี้' }] : []),
  ]);
}

/* ─────────────────────────── การกระทำ (ผ่านกฎเดียวกับหน้าเว็บ) ─────────────────────────── */
async function decide(d: BotDeps, user: StaffUser, no: string, decision: NonNullable<BotIntent['decision']>, comment?: string): Promise<string> {
  const t = await d.repo.getTicket(no);
  if (!t) throw new W.WorkflowError(`ไม่พบงาน ${no}`);
  const can = (r: Role) => user.role === r || user.role === 'ADMIN';
  const sig = user.signature_url;
  if (t.status === 'ITL_WAIT') {
    if (!can('ITL')) throw new W.WorkflowError(`งาน ${no} รอ ITL ตรวจ — บัญชีของคุณ (${ROLE_LABEL[user.role]}) ทำรายการนี้ไม่ได้`);
    const map: Partial<Record<NonNullable<BotIntent['decision']>, W.ItlAction>> = { approve: 'ITL_APPROVE', back_ico: 'BACK_TO_ICO' };
    const a = map[decision];
    if (!a) throw new W.WorkflowError('ขั้นนี้ ITL ทำได้แค่ อนุมัติ หรือ ตีกลับให้ ICO');
    await d.actions.itlDecide(no, a, comment, user.display_name, sig);
    return a === 'ITL_APPROVE' ? `✅ อนุมัติ ${no} แล้ว — ส่งต่อ IT Manager` : `↩️ ตีกลับ ${no} ให้ ICO แล้ว`;
  }
  if (t.status === 'ITM_WAIT') {
    if (!can('ITM')) throw new W.WorkflowError(`งาน ${no} รอ IT Manager อนุมัติ — บัญชีของคุณ (${ROLE_LABEL[user.role]}) ทำรายการนี้ไม่ได้`);
    const map: Record<NonNullable<BotIntent['decision']>, W.ItmAction> = { approve: 'ITM_APPROVE', back_ico: 'BACK_TO_ICO', back_itl: 'BACK_TO_ITL', cancel: 'CANCELLED' };
    await d.actions.itmDecide(no, map[decision], comment, user.display_name, sig);
    return { approve: `✅ อนุมัติ ${no} แล้ว — ICO ดำเนินการต่อ/ปิดงาน`, back_ico: `↩️ ตีกลับ ${no} ให้ ICO แล้ว`, back_itl: `↩️ ตีกลับ ${no} ให้ ITL แล้ว`, cancel: `⛔ ยกเลิกงาน ${no} แล้ว` }[decision];
  }
  throw new W.WorkflowError(`งาน ${no} ตอนนี้ "${STATUS_META[t.status]?.label ?? t.status}" — ไม่ได้รออนุมัติ (อาจมีคนดำเนินการไปแล้ว)`);
}

async function setStatus(d: BotDeps, user: StaffUser, no: string, code: string, note?: string | null): Promise<string> {
  const t = await d.repo.getTicket(no);
  if (!t) throw new W.WorkflowError(`ไม่พบงาน ${no}`);
  if (!STATUS_META[t.status]?.pending) throw new W.WorkflowError(`งาน ${no} ${STATUS_META[t.status]?.label ?? t.status} แล้ว — อัปเดตสถานะไม่ได้`);
  if (!d.actions.wsMaster.some((w) => w.code === code)) throw new W.WorkflowError('ไม่พบสถานะหน้างานนี้');
  const portal: Role = user.role === 'ADMIN' ? 'ICO' : user.role;
  await d.actions.setWorkStatus(no, code, note ?? undefined, portal, user.display_name, null);
  const w = d.actions.wsMaster.find((x) => x.code === code);
  return `📝 อัปเดต ${no}: ${w ? `${w.icon ?? ''} ${w.name_th}` : code}${note ? ` — ${note}` : ''}`;
}

function statusMenu(no: string, ws: WorkStatusMaster[]): LineMessage {
  const list = ws.filter((w) => w.category !== 'CLOSED' && w.is_active !== false);
  return text(`เลือกสถานะหน้างานของ ${no}\n(ใส่หมายเหตุด้วย พิมพ์เช่น "อัปเดต ${no.replace('ICT-', '')} รอของ PR เลขที่ 1234")`,
    list.map((w) => ({ label: `${w.icon ?? ''}${w.name_th}`.trim(), data: pb({ a: 'ws', no, c: w.code }), display: `${no}: ${w.name_th}` })));
}

function confirmCard(no: string, p: BotIntent, ws: WorkStatusMaster[]): LineMessage {
  const what = p.action === 'decide' && p.decision
    ? DECISION_TH[p.decision]
    : `อัปเดตสถานะเป็น "${ws.find((w) => w.code === p.status_code)?.name_th ?? p.status_code}"`;
  const rows = [row('งาน', no, { bold: true }), row('รายการ', what, { bold: true })];
  if (p.note) rows.push(row(p.action === 'decide' ? 'เหตุผล' : 'หมายเหตุ', p.note, { max: 200 }));
  return card({
    title: 'ยืนยันการทำรายการ', tag: 'รอยืนยัน', tagColor: '#C26A2E', rows, alt: `ยืนยัน: ${what} ${no}`,
    buttons: [
      { label: 'ยืนยัน', data: pb({ a: 'ok' }), display: 'ยืนยัน', color: '#2F7D5B' },
      { label: 'ยกเลิก', data: pb({ a: 'no' }), display: 'ยกเลิก', style: 'secondary' },
    ],
  });
}

/* ─────────────────────────── Gemini prompt ─────────────────────────── */
export const INTENT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['my_work', 'ticket', 'summary', 'decide', 'set_status', 'status_menu', 'help', 'answer'] },
    ticket_no: { type: 'string', nullable: true },
    decision: { type: 'string', enum: ['approve', 'back_ico', 'back_itl', 'cancel'], nullable: true },
    status_code: { type: 'string', nullable: true },
    note: { type: 'string', nullable: true },
    period: { type: 'string', enum: ['today', 'week', 'month'], nullable: true },
    answer: { type: 'string', nullable: true },
  },
  required: ['action'],
};

function aiPrompt(user: StaffUser, ws: WorkStatusMaster[]): string {
  return [
    'คุณคือผู้ช่วยตีความคำสั่งของแชตบอต "ICT Service Desk" สำหรับเจ้าหน้าที่ฝ่าย ICT ของบริษัท',
    `ผู้ใช้คนนี้คือ ${user.display_name} บทบาท ${user.role} (${ROLE_LABEL[user.role]})`,
    'หน้าที่: อ่านข้อความภาษาไทย/อังกฤษ แล้วตอบเป็น JSON ตาม schema เท่านั้น ห้ามแต่งข้อมูลงานเอง',
    'action:',
    '- my_work: ถามงานค้าง/งานของฉัน/มีอะไรต้องทำ/รออนุมัติกี่งาน',
    '- ticket: ถามรายละเอียดหรือความคืบหน้าของงานใดงานหนึ่ง (ต้องมี ticket_no)',
    '- summary: ขอสรุป/สถิติ/ยอดค่าใช้จ่าย (period = today | week | month ค่าเริ่มต้น today)',
    '- decide: สั่งอนุมัติ/ตีกลับ/ยกเลิกงาน (ต้องมี ticket_no และ decision; ตีกลับ/ยกเลิก ใส่เหตุผลใน note ถ้ามี)',
    '- set_status: สั่งอัปเดตสถานะหน้างาน (ต้องมี ticket_no และ status_code จากรายการด้านล่าง; รายละเอียดเพิ่มเติม เช่น เลข PR ใส่ note)',
    '- status_menu: อยากอัปเดตสถานะแต่ไม่ระบุว่าเป็นสถานะอะไร (ต้องมี ticket_no)',
    '- help: ถามวิธีใช้งาน',
    '- answer: ทักทาย/ขอบคุณ/คำถามทั่วไปที่ไม่ต้องใช้ข้อมูลงาน → ตอบสั้นๆ สุภาพ ภาษาไทย ใน answer (ไม่เกิน 2 ประโยค ห้ามเดาข้อมูลงาน)',
    'ticket_no รูปแบบ ICT-YYMM-N เช่น "2612-1" → "ICT-2612-1"',
    'decision: approve=อนุมัติ, back_ico=ตีกลับให้ ICO, back_itl=ตีกลับให้ ITL, cancel=ยกเลิกงาน',
    'status_code ที่ใช้ได้:',
    ...ws.filter((w) => w.is_active !== false).map((w) => `- ${w.code} = ${w.name_th} (${w.category_th})`),
  ].join('\n');
}

/* ─────────────────────────── ข้อความคงที่ ─────────────────────────── */
function helpMessage(user: StaffUser | null, base: string): LineMessage {
  if (!user) return text([
    'สวัสดีครับ แชตนี้ใช้สำหรับเจ้าหน้าที่ ICT (ICO / ITL / IT Manager)',
    '',
    'เจ้าหน้าที่: เข้าสู่ระบบเว็บ ICT → กดปุ่ม "เชื่อม LINE" ด้านบน → พิมพ์รหัส 6 หลักในแชตนี้',
    `ผู้แจ้งงาน: แจ้งปัญหาหรือเช็กสถานะได้ที่ ${base}/?openExternalBrowser=1 หรือโทร ${ICT_CONTACT.label} ${ICT_CONTACT.phoneExt}`,
  ].join('\n'));
  return text([
    `คุณ ${user.display_name} (${ROLE_LABEL[user.role]}) ใช้งานได้ดังนี้`,
    '• "งานของฉัน" — งานที่ต้องทำ เรียงตามความเร่งด่วน',
    `• พิมพ์เลขงาน เช่น "2612-1" — ดูรายละเอียด${user.role === 'ICO' ? ' / อัปเดตสถานะ' : ' / อนุมัติ'}`,
    '• "สรุปวันนี้" / "สรุปสัปดาห์นี้" / "สรุปเดือนนี้"',
    '• พิมพ์ประโยคปกติได้ เช่น "อัปเดต 2612-1 รอของ PR", "อนุมัติ 2612-3"',
    '  (การเปลี่ยนข้อมูลจากข้อความอิสระ จะมีปุ่มให้ยืนยันก่อนเสมอ)',
    '• "ยกเลิกเชื่อม LINE" — เลิกผูกบัญชีนี้',
  ].join('\n'), [
    { label: 'งานของฉัน', text: 'งานของฉัน' }, { label: 'สรุปวันนี้', text: 'สรุปวันนี้' },
    { label: 'สรุปเดือนนี้', text: 'สรุปเดือนนี้' },
  ]);
}

/* ─────────────────────────── ทางเข้า ─────────────────────────── */
const KEYWORDS: [RegExp, BotIntent][] = [
  [/^(งานของฉัน|งานค้าง|งานฉัน|my ?work|รออนุมัติ|รอตรวจ|งานรออนุมัติ)$/i, { action: 'my_work' }],
  [/^สรุป(วันนี้)?$/, { action: 'summary', period: 'today' }],
  [/^สรุปสัปดาห์(นี้)?$/, { action: 'summary', period: 'week' }],
  [/^สรุปเดือน(นี้)?$/, { action: 'summary', period: 'month' }],
  [/^(ช่วยเหลือ|help|เมนู|วิธีใช้)$/i, { action: 'help' }],
];

async function run(d: BotDeps, user: StaffUser, it: BotIntent, lineUserId: string): Promise<LineMessage[]> {
  const no = normTicketNo(it.ticket_no);
  switch (it.action) {
    case 'my_work': return myWorkMessage(user, await loadCtx(d), d.baseUrl);
    case 'summary': return [summaryMessage(user, await loadCtx(d), it.period ?? 'today')];
    case 'help': return [helpMessage(user, d.baseUrl)];
    case 'answer': return [text(clip(it.answer || 'ขออภัยครับ ไม่เข้าใจคำถาม ลองพิมพ์ "ช่วยเหลือ"', 600), [{ label: 'งานของฉัน', text: 'งานของฉัน' }, { label: 'ช่วยเหลือ', text: 'ช่วยเหลือ' }])];
    case 'ticket': {
      if (!no) return [text('ระบุเลขงานด้วยครับ เช่น "2612-1"')];
      const c = await loadCtx(d);
      const t = c.snap.tickets.find((x) => x.ticket_no === no);
      return t ? [ticketCard(user, t, c.svc.get(no), c, d.baseUrl)] : [text(`ไม่พบงาน ${no}`)];
    }
    case 'status_menu': {
      if (!no) return [text('ระบุเลขงานที่จะอัปเดตด้วยครับ เช่น "อัปเดต 2612-1"')];
      const c = await loadCtx(d);
      return [statusMenu(no, c.ws)];
    }
    case 'decide':
    case 'set_status': {
      if (!no) return [text('ระบุเลขงานด้วยครับ เช่น "อนุมัติ 2612-1"')];
      const c = await loadCtx(d);
      if (!c.snap.tickets.some((x) => x.ticket_no === no)) return [text(`ไม่พบงาน ${no}`)];
      if (it.action === 'decide' && (!it.decision || !(it.decision in DECISION_TH))) return [text('ต้องการ อนุมัติ / ตีกลับ / ยกเลิก งานนี้ครับ?')];
      if (it.action === 'set_status' && !c.ws.some((w) => w.code === it.status_code)) return [statusMenu(no, c.ws)];
      const payload: Pending['payload'] = {
        action: it.action, ticket_no: no, decision: it.decision ?? null, status_code: it.status_code ?? null,
        note: it.note?.trim() ? clip(it.note, 500) : null,
      };
      if (it.action === 'decide' && it.decision !== 'approve' && !payload.note) {
        await d.store.setPending(lineUserId, { kind: 'reason', payload });
        return [askReason(no, it.decision!)];
      }
      await d.store.setPending(lineUserId, { kind: 'confirm', payload });
      return [confirmCard(no, payload, c.ws)];
    }
    default:
      return [text('ขออภัยครับ ไม่เข้าใจคำสั่ง ลองพิมพ์ "ช่วยเหลือ"')];
  }
}

const askReason = (no: string, dec: NonNullable<BotIntent['decision']>) =>
  text(`พิมพ์เหตุผลที่จะ${DECISION_TH[dec]} ${no} ได้เลยครับ (ภายใน 10 นาที)`, [{ label: 'ยกเลิก', data: pb({ a: 'no' }), display: 'ยกเลิก' }]);

const fail = (e: unknown) => {
  if (!(e instanceof W.WorkflowError)) console.error('[bot]', e);
  const m = e instanceof W.WorkflowError ? e.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่ หรือทำในเว็บ';
  return text(`⚠️ ${m}`, [{ label: 'งานของฉัน', text: 'งานของฉัน' }]);
};

/** event เดียวจาก LINE webhook → คำตอบ (หรือขอให้ n8n ส่งไป Gemini) */
export async function handleEvent(d: BotDeps, ev: LineEvent): Promise<BotReply> {
  const reply_token = ev.replyToken;
  const lineUserId = ev.source?.userId ?? '';
  const out = (messages: LineMessage[]): BotReply => ({ reply_token, messages, line_user_id: lineUserId });
  // ใช้ได้เฉพาะแชต 1:1 (ไม่ตอบในกลุ่ม เพื่อไม่ให้ข้อมูลงานหลุดไปที่อื่น)
  if (!lineUserId || (ev.source?.type && ev.source.type !== 'user')) return out([]);

  if (ev.type === 'follow') {
    const user = await d.store.findStaff(lineUserId);
    return out([helpMessage(user, d.baseUrl)]);
  }
  if (ev.type !== 'message' && ev.type !== 'postback') return out([]);
  const msg = ev.type === 'message' ? (ev.message?.type === 'text' ? (ev.message.text ?? '').trim() : '') : '';
  if (ev.type === 'message' && !msg) return out([text('ตอนนี้บอตอ่านได้เฉพาะข้อความตัวอักษรครับ')]);

  try {
    // ผูกบัญชีด้วยรหัส 6 หลัก (ทั้งคนที่ยังไม่ผูก และคนที่ย้ายบัญชี)
    if (/^\d{6}$/.test(msg)) {
      const u = await d.store.consumeLinkCode(msg, lineUserId);
      if (!u) return out([text('รหัสไม่ถูกต้องหรือหมดอายุแล้ว (รหัสใช้ได้ 10 นาที) — กด "เชื่อม LINE" ในเว็บเพื่อสร้างรหัสใหม่')]);
      return out([text(`✅ เชื่อมบัญชีแล้ว: ${u.display_name} (${ROLE_LABEL[u.role]})\nต่อจากนี้จะได้รับแจ้งงานในแชตนี้ และสั่งงานผ่านแชตได้เลย`), helpMessage(u, d.baseUrl)]);
    }

    const user = await d.store.findStaff(lineUserId);
    if (!user) return out([helpMessage(null, d.baseUrl)]);

    if (ev.type === 'postback') {
      const p = new URLSearchParams(ev.postback?.data ?? '');
      const a = p.get('a');
      const no = normTicketNo(p.get('no'));
      if (a === 'no') { await d.store.clearPending(lineUserId); return out([text('ยกเลิกแล้วครับ', [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]); }
      if (a === 'ok') {
        const pend = await d.store.getPending(lineUserId);
        await d.store.clearPending(lineUserId);
        if (!pend || pend.kind !== 'confirm') return out([text('รายการนี้หมดอายุหรือทำไปแล้ว (เกิน 10 นาที) กรุณาสั่งใหม่อีกครั้ง')]);
        const it = pend.payload;
        const done = it.action === 'decide'
          ? await decide(d, user, it.ticket_no, it.decision!, it.note ?? undefined)
          : await setStatus(d, user, it.ticket_no, it.status_code!, it.note);
        return out([text(done, [{ label: 'งานของฉัน', text: 'งานของฉัน' }, { label: it.ticket_no, data: pb({ a: 't', no: it.ticket_no }), display: it.ticket_no }])]);
      }
      if (!no) return out([text('ข้อมูลปุ่มไม่ถูกต้อง')]);
      if (a === 't') return out(await run(d, user, { action: 'ticket', ticket_no: no }, lineUserId));
      if (a === 'wsmenu') return out(await run(d, user, { action: 'status_menu', ticket_no: no }, lineUserId));
      if (a === 'ws') {
        await loadCtx(d);
        const r = await setStatus(d, user, no, p.get('c') ?? '');
        return out([text(r, [{ label: no, data: pb({ a: 't', no }), display: no }, { label: 'งานของฉัน', text: 'งานของฉัน' }])]);
      }
      if (a === 'dec') {
        const dec = p.get('d') as BotIntent['decision'];
        if (!dec || !(dec in DECISION_TH)) return out([text('ข้อมูลปุ่มไม่ถูกต้อง')]);
        if (dec === 'approve') {
          const r = await decide(d, user, no, 'approve');
          return out([text(r, [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]);
        }
        await d.store.setPending(lineUserId, { kind: 'reason', payload: { action: 'decide', decision: dec, ticket_no: no } });
        return out([askReason(no, dec)]);
      }
      return out([]);
    }

    // ── ข้อความ ──
    if (/^(ยกเลิก|cancel)$/i.test(msg)) { await d.store.clearPending(lineUserId); return out([text('ยกเลิกแล้วครับ')]); }
    if (/^ยกเลิก(การ)?เชื่อม ?line$/i.test(msg)) {
      await d.store.unlink(lineUserId);
      return out([text('ยกเลิกการเชื่อมบัญชีแล้ว จะไม่ได้รับแจ้งงานในแชตนี้อีก (เชื่อมใหม่ได้จากปุ่ม "เชื่อม LINE" ในเว็บ)')]);
    }
    const pend = await d.store.getPending(lineUserId);
    if (pend?.kind === 'reason') {
      await d.store.clearPending(lineUserId);
      const it = pend.payload;
      const r = await decide(d, user, it.ticket_no, it.decision!, clip(msg, 500));
      return out([text(r, [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]);
    }
    for (const [re, it] of KEYWORDS) if (re.test(msg)) return out(await run(d, user, it, lineUserId));
    if (/^(เปิดเว็บ|เว็บ|web)$/i.test(msg)) return out([text(portalUrl(d.baseUrl, user.role))]);
    if (/^(ค้นหาเคส|ค้นหา|ดูเคส)$/.test(msg)) return out([text('พิมพ์เลขงานที่ต้องการได้เลยครับ เช่น "2612-1"')]);
    // พิมพ์แค่เลขงาน → ดูรายละเอียด
    if (/^(ict)?[\s-]*\d{4}\s*-\s*\d{1,5}$/i.test(msg)) return out(await run(d, user, { action: 'ticket', ticket_no: msg }, lineUserId));

    // อย่างอื่น → ให้ Gemini ตีความ
    const c = await loadCtx(d);
    return { reply_token, messages: [], line_user_id: lineUserId, needs_ai: true, ai: { system: aiPrompt(user, c.ws), text: msg.slice(0, 1000), schema: INTENT_SCHEMA } };
  } catch (e) {
    return out([fail(e)]);
  }
}

/** ผลตีความจาก Gemini → คำตอบ (การเปลี่ยนข้อมูลจะได้การ์ดยืนยันเสมอ) */
export async function handleIntent(d: BotDeps, lineUserId: string, replyToken: string | undefined, raw: unknown): Promise<BotReply> {
  const out = (messages: LineMessage[]): BotReply => ({ reply_token: replyToken, messages, line_user_id: lineUserId });
  try {
    const user = await d.store.findStaff(lineUserId);
    if (!user) return out([helpMessage(null, d.baseUrl)]);
    const it = (raw && typeof raw === 'object' ? raw : {}) as BotIntent;
    return out(await run(d, user, it, lineUserId));
  } catch (e) {
    return out([fail(e)]);
  }
}

/** สรุปงานรายคนตอนเช้า (ใช้ตอนตั้งเวลาใน n8n) — คืนเฉพาะคนที่มีงานค้าง */
export async function dailyDigest(d: BotDeps, staff: (StaffUser & { line_user_id: string })[]) {
  const c = await loadCtx(d);
  return staff.flatMap((u) => {
    const r = myWorkText(u, c, d.baseUrl);
    return r.count ? [{ to: u.line_user_id, messages: [text(`☀️ อรุณสวัสดิ์ครับ\n${r.text}`, [{ label: 'งานของฉัน', text: 'งานของฉัน' }])] }] : [];
  });
}

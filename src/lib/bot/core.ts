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
import { card, clip, pb, quick, row, text, type Btn, type LineMessage, type QuickItem } from './line';
import type { AIContent, AIPart, BotAI } from './gemini';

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
  /** ความจำบทสนทนาของโหมดเลขา (migration 012) — ไม่มีตารางก็ใช้งานได้ แค่จำไม่ได้ */
  history?(lineUserId: string): Promise<{ role: 'user' | 'model'; content: string }[]>;
  remember?(lineUserId: string, question: string, answer: string): Promise<void>;
  forget?(lineUserId: string): Promise<void>;
}

export interface BotDeps {
  store: BotStore;
  repo: Repository;
  actions: TicketActions;
  baseUrl: string;
  now?: () => Date;
  /** Gemini ฝั่งเซิร์ฟเวอร์ (มี = แปลคำถาม + อ่านข้อมูลจริงแล้วอธิบาย · ไม่มี = ส่งให้ n8n แปลคำถามอย่างเดียว) */
  ai?: BotAI | null;
}

/** สิ่งที่ Gemini ตีความได้จากข้อความอิสระ */
export interface BotIntent {
  action: 'my_work' | 'ticket' | 'summary' | 'decide' | 'set_status' | 'status_menu' | 'help' | 'answer' | 'find' | 'stats' | 'analyze';
  /** find: กลุ่มงาน */
  group?: FindGroup | null;
  /** find: คำค้น (แผนก / ผู้แจ้ง / รหัสทรัพย์สิน / ประเภทงาน / คำในอาการ) */
  query?: string | null;
  /** คำค้นหลายแบบ (คำพ้อง ไทย/อังกฤษ) — ตรงคำใดคำหนึ่งก็นับ */
  keywords?: string[] | null;
  /** stats: จัดอันดับตาม */
  dimension?: StatDim | null;
  /** เดือนที่ระบุ (YYYY-MM ค.ศ.) — ใช้กับ summary / find / stats */
  month?: string | null;
  /** stats: ช่วงเวลา */
  range?: 'today' | 'week' | 'month' | 'year' | 'all' | null;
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

export type StatDim = 'department' | 'category' | 'requester' | 'asset' | 'staff' | 'location';
const DIM_LABEL: Record<StatDim, string> = {
  department: 'แผนก', category: 'ประเภทงาน', requester: 'ผู้แจ้ง', asset: 'รหัสทรัพย์สิน', staff: 'ผู้รับผิดชอบ', location: 'สถานที่',
};
const RANGE_LABEL = { today: 'วันนี้', week: 'สัปดาห์นี้', month: 'เดือนนี้', year: 'ปีนี้', all: 'ทั้งหมด' } as const;
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
interface MonthRange { since: string; until: string; sinceDay: string; untilDay: string; label: string }
/** "2026-10" / "2569-10" → ช่วงเวลาของเดือนนั้น (เวลาไทย) · ไม่ถูกต้อง = null */
export function monthRange(ym: string | null | undefined): MonthRange | null {
  const m = String(ym ?? '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return null;
  let y = Number(m[1]); const mo = Number(m[2]);
  if (y > 2400) y -= 543;
  if (mo < 1 || mo > 12) return null;
  const a = new Date(Date.UTC(y, mo - 1, 1)), b = new Date(Date.UTC(y, mo, 1));
  return {
    since: new Date(a.getTime() - 7 * 36e5).toISOString(), until: new Date(b.getTime() - 7 * 36e5).toISOString(),
    sinceDay: a.toISOString().slice(0, 10), untilDay: b.toISOString().slice(0, 10), label: `${TH_MONTHS[mo - 1]} ${y + 543}`,
  };
}
/** กันกรณี Gemini ใส่ "เดือน 10" / "ตุลา" ไว้ในคำค้น แทนที่จะใส่ month → แยกออกมาเป็นเดือน */
function monthFromText(q: string | null | undefined, now: Date): { month: string | null; rest: string } {
  let rest = String(q ?? '');
  const th = new Date(now.getTime() + 7 * 36e5);
  const pick = (mo: number, y?: number) => {
    let year = y ? (y > 2400 ? y - 543 : y < 100 ? 2000 + (y > 50 ? y - 43 : y) : y) : th.getUTCFullYear();
    if (!y && mo > th.getUTCMonth() + 1) year -= 1; // ไม่ระบุปี + เดือนยังไม่ถึง → ปีที่แล้ว
    return `${year}-${String(mo).padStart(2, '0')}`;
  };
  let month: string | null = null;
  const num = rest.match(/เดือน(?:ที่)?\s*(\d{1,2})(?:\s*[/-]?\s*(\d{2,4}))?/);
  if (num && Number(num[1]) >= 1 && Number(num[1]) <= 12) { month = pick(Number(num[1]), num[2] ? Number(num[2]) : undefined); rest = rest.replace(num[0], ''); }
  if (!month) {
    const i = [...TH_MONTHS, ...TH_MONTHS_SHORT].findIndex((n) => rest.includes(n.replace(/\.$/, '')) || rest.includes(n.slice(0, 4)));
    if (i >= 0) { month = pick((i % 12) + 1); rest = rest.replace(new RegExp(`(เดือน)?\\s*${[...TH_MONTHS, ...TH_MONTHS_SHORT][i].slice(0, 4).replace(/\./g, '\\.')}\\S*`), ''); }
  }
  return { month, rest: rest.replace(/\s+/g, ' ').trim() };
}

/** วันเริ่มของช่วงเวลา (นับตามเวลาไทย) → ISO */
function rangeStart(now: Date, r: keyof typeof RANGE_LABEL): string {
  if (r === 'all') return '0000';
  const th = new Date(now.getTime() + 7 * 36e5);
  const d = new Date(Date.UTC(th.getUTCFullYear(), r === 'year' ? 0 : th.getUTCMonth(), r === 'year' || r === 'month' ? 1 : th.getUTCDate()));
  if (r === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return new Date(d.getTime() - 7 * 36e5).toISOString();
}

/** คำค้นทั้งหมดจาก query + keywords (ตัดคำสั้นเกิน/คำทั่วไป) */
function searchTerms(it: Pick<BotIntent, 'query' | 'keywords'>): string[] {
  const stop = new Set(['งาน', 'เคส', 'มี', 'ไหน', 'บ้าง', 'ที่', 'เคย', 'ทำ', 'อะไร', 'ของ', 'case']);
  // มี keywords จาก AI → ใช้ keywords (แม่นกว่า) · ไม่มี → แตกคำจาก query
  const raw = it.keywords?.length ? it.keywords : String(it.query ?? '').split(/[\s,/]+/);
  return [...new Set(raw.map((x) => String(x ?? '').trim().toLowerCase()).filter((x) => x.length >= 2 && !stop.has(x)))];
}
/** ข้อความทั้งหมดของงานที่ใช้ค้น (ผู้แจ้ง + สิ่งที่ ICO บันทึก) */
function haystack(t: Ticket, sv: TicketService | undefined): string {
  return [t.ticket_no, t.department, t.requester_name, t.location, t.issue_detail, t.asset_id, t.job_category,
    sv?.asset_id, sv?.job_category, sv?.staff_name, sv?.inspection_detail, sv?.action_detail, sv?.spare_parts_detail,
    sv?.close_summary, sv?.recommendations, sv?.additional_notes, sv?.work_status_note].map((v) => String(v ?? '')).join(' ').toLowerCase();
}
/**
 * ทำให้คำสะกดต่างกันเล็กน้อยเทียบกันได้: ตัดวรรณยุกต์/ไม้ไต่คู้/การันต์/สระอะ/ช่องว่าง/ขีด
 * เช่น "อแด็ปเตอ" ≈ "อะแดปเตอร์" · "ปริ้นเตอร์" ≈ "ปรินเตอร์" · "Wi-Fi" ≈ "wifi"
 */
export const fold = (x: string) => x.toLowerCase().normalize('NFC').replace(/[\u0E31\u0E47-\u0E4E\u0E30\s\-_.]/g, '').replace(/ร$/, '');
const matchAny = (h: string, terms: string[]) => {
  if (!terms.length) return true;
  const hf = fold(h);
  return terms.some((w) => h.includes(w) || (fold(w).length >= 3 && hf.includes(fold(w))));
};

export type FindGroup = 'waiting' | 'itl' | 'itm' | 'mgr' | 'ico' | 'final' | 'open' | 'urgent' | 'done' | 'void' | 'closedm' | 'all';
const FIND_LABEL: Record<FindGroup, string> = {
  waiting: 'รอของ / PR / รอผู้ขาย', itl: 'รอ ITL ตรวจ', itm: 'รอ IT Manager อนุมัติ', mgr: 'รอหัวหน้างานอนุมัติ',
  ico: 'ICO กำลังดำเนินการ', final: 'อนุมัติแล้ว รอปิดงาน', open: 'งานที่ยังเปิดอยู่ทั้งหมด', urgent: 'ด่วน / เลยกำหนด',
  done: 'ปิดงานแล้ว', void: 'ไม่อนุมัติ / ยกเลิก', closedm: 'งานที่กดปิดในเดือน', all: 'ทุกงาน',
};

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
  const others: { label: string; n: number; g?: FindGroup }[] = [];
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
      { label: 'รอของ/PR', g: 'waiting', n: open.filter((t) => ['ICO_WORK', 'ICO_FINAL'].includes(t.status) && isWaiting(c, s(t)?.work_status)).length },
      { label: 'รอ ITL', g: 'itl', n: open.filter((t) => t.status === 'ITL_WAIT').length },
      { label: 'รอ IT MGR', g: 'itm', n: open.filter((t) => t.status === 'ITM_WAIT').length },
      { label: 'รอหัวหน้างาน', g: 'mgr', n: open.filter((t) => t.status === 'OPEN' || t.status === 'MGR_WAIT').length },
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
      { label: 'ICO กำลังทำ', g: 'ico', n: open.filter((t) => t.status === 'ICO_WORK').length },
      { label: 'รอ IT MGR', g: 'itm', n: open.filter((t) => t.status === 'ITM_WAIT').length },
      { label: 'อนุมัติแล้ว รอปิด', g: 'final', n: open.filter((t) => t.status === 'ICO_FINAL').length },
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
      { label: 'รอ ITL', g: 'itl', n: open.filter((t) => t.status === 'ITL_WAIT').length },
      { label: 'อนุมัติแล้ว รอปิด', g: 'final', n: open.filter((t) => t.status === 'ICO_FINAL').length },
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

export function myWorkText(user: StaffUser, c: Ctx, base: string): { text: string; count: number; nos: string[]; others: { label: string; n: number; g?: FindGroup }[] } {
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
  return { text: lines.join('\n'), count, nos: mine.flatMap((g) => g.items.map((x) => x.t.ticket_no)), others };
}

function myWorkMessage(user: StaffUser, c: Ctx, base: string): LineMessage[] {
  const r = myWorkText(user, c, base);
  const q: QuickItem[] = r.nos.slice(0, 8).map((no) => ({ label: no, data: pb({ a: 't', no }), display: no }));
  // ปุ่มดูรายการงานที่รอคนอื่น (เช่น "รอของ/PR 1" → กดดูว่างานไหน)
  for (const o of r.others) if (o.g) q.push({ label: `ดู${o.label} (${o.n})`, data: pb({ a: 'find', g: o.g }), display: `ดูงาน${o.label}` });
  q.push({ label: 'สรุปวันนี้', text: 'สรุปวันนี้' });
  return [text(r.text, q)];
}

/* ─────────────────────────── รายละเอียดเคส ─────────────────────────── */
function decisionButtons(user: StaffUser, t: Ticket, s: TicketService | undefined): Btn[] {
  const no = t.ticket_no;
  const can = (r: Role) => user.role === r || user.role === 'ADMIN';
  if (t.status === 'ITL_WAIT' && can('ITL')) return [
    { label: 'อนุมัติ ส่ง IT MGR', data: pb({ a: 'dec', no, d: 'approve' }), display: `อนุมัติ ${no}`, color: '#2F7D5B' },
    { label: 'อนุมัติ + ใส่ความเห็น', data: pb({ a: 'dec', no, d: 'approve', cm: '1' }), display: `อนุมัติ ${no} พร้อมความเห็น`, style: 'secondary' },
    { label: 'ตีกลับ ICO', data: pb({ a: 'dec', no, d: 'back_ico' }), display: `ตีกลับ ${no}`, color: '#C24A3E' },
  ];
  if (t.status === 'ITM_WAIT' && can('ITM')) return [
    { label: 'อนุมัติ', data: pb({ a: 'dec', no, d: 'approve' }), display: `อนุมัติ ${no}`, color: '#2F7D5B' },
    { label: 'อนุมัติ + ใส่ความเห็น', data: pb({ a: 'dec', no, d: 'approve', cm: '1' }), display: `อนุมัติ ${no} พร้อมความเห็น`, style: 'secondary' },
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
/* ─────────────── ตัวเลขสรุปชุดเดียว (ใช้ทั้งสรุปวัน/สัปดาห์/เดือน ให้ตรงกับหน้า Dashboard) ───────────────
 * - แจ้งเข้า   = request_date อยู่ในช่วง
 * - ปิดงาน     = สถานะ DONE และ closed_at (เวลาที่กดปิดในระบบ — แบบเดียวกับ Dashboard) อยู่ในช่วง · ไม่มี closed_at ใช้ "วันที่เสร็จ"
 * - ค่าใช้จ่าย  = ของงานที่แจ้งเข้าในช่วง (แบบเดียวกับกราฟค่าใช้จ่ายรายเดือนใน Dashboard)
 * - ประเมิน    = แบบประเมินของงานที่แจ้งเข้าในช่วง (แบบเดียวกับ Dashboard)
 * หน้า Dashboard หลักนับทุกอย่างตาม "วันที่แจ้ง" → ส่วน "งานที่แจ้งเข้า" ของบอตตรงกับ Dashboard
 * บรรทัด "งานที่ปิดในเดือนนี้" เป็นมุมเสริม (นับตามวันที่ปิด) ไม่มีในการ์ดหลักของ Dashboard
 * งานที่แจ้งเข้า = ปิดแล้ว + ยังค้าง + ไม่อนุมัติ/ยกเลิก เสมอ (บวกกันลงตัว)
 */
function closedAtOf(c: Ctx, t: Ticket): string {
  if (t.closed_at) return t.closed_at;
  const f = c.svc.get(t.ticket_no)?.finish_date;
  return f ? new Date(Date.parse(`${f.slice(0, 10)}T00:00:00Z`) - 7 * 36e5).toISOString() : '';
}
function periodFigures(c: Ctx, since: string, until: string) {
  const T = c.snap.tickets;
  const inR = (iso: string | null | undefined) => !!iso && iso >= since && iso < until;
  const created = T.filter((t) => inR(t.request_date));
  const done = created.filter((t) => t.status === 'DONE');
  const doneSameRange = done.filter((t) => inR(closedAtOf(c, t))).length;
  const open = created.filter((t) => STATUS_META[t.status]?.pending);
  const voided = created.filter((t) => t.status === 'REJECTED' || t.status === 'CANCELLED');
  const closed = T.filter((t) => t.status === 'DONE' && inR(closedAtOf(c, t)));
  const carried = closed.filter((t) => t.request_date < since).length;
  const cost = created.reduce((n, t) => n + (Number(c.svc.get(t.ticket_no)?.repair_cost) || 0), 0);
  // คะแนน = แบบประเมินของงานที่แจ้งเข้าในช่วงนี้ (แบบเดียวกับหน้า Dashboard)
  const ids = new Set(created.map((t) => t.ticket_no));
  const scores = c.snap.surveys.filter((x) => ids.has(x.ticket_no) && x.score_total != null).map((x) => Number(x.score_total));
  return { created, done, doneSameRange, open, voided, closed, carried, cost, scores };
}
/** แยกงานค้างตามขั้นตอน (เรียงตามลำดับ flow) เช่น "รอ ITL 2 (ICT-2612-1, ICT-2612-4)" */
const STAGE_ORDER = ['OPEN', 'MGR_WAIT', 'ICO_WORK', 'ITL_WAIT', 'ITM_WAIT', 'ICO_FINAL'];
function stageBreakdown(c: Ctx, open: Ticket[], withNos = true): string[] {
  const g = new Map<string, Ticket[]>();
  for (const t of [...open].sort((a, b) => STAGE_ORDER.indexOf(a.status) - STAGE_ORDER.indexOf(b.status) || a.request_date.localeCompare(b.request_date))) {
    const w = ['ICO_WORK', 'ICO_FINAL'].includes(t.status) ? wsOf(c, c.svc.get(t.ticket_no)?.work_status) : null;
    const k = `${STATUS_META[t.status]?.short ?? t.status}${w && isWaiting(c, w.code) ? ` · ${w.name_th}` : ''}`;
    g.set(k, [...(g.get(k) ?? []), t]);
  }
  return [...g.entries()].map(([k, l]) => `   – ${k} ${l.length}${withNos ? ` (${l.slice(0, 4).map((t) => t.ticket_no).join(', ')}${l.length > 4 ? ` +${l.length - 4}` : ''})` : ''}`);
}

function figureLines(f: ReturnType<typeof periodFigures>, label: string, c?: Ctx): string[] {
  const later = f.done.length - f.doneSameRange;
  const other = f.created.length - f.done.length - f.open.length - f.voided.length;
  return [
    `งานที่แจ้งเข้า${label} ${f.created.length} งาน${f.created.length ? ' — ตอนนี้:' : ''}`,
    ...(f.created.length ? [
      `• ปิดแล้ว ${f.done.length} งาน${later > 0 ? ` (ปิด${label} ${f.doneSameRange} · ปิดหลังจากนั้น ${later})` : ''}`,
      `• ยังค้าง ${f.open.length} งาน`,
      ...(c && f.open.length ? stageBreakdown(c, f.open) : []),
      ...(f.voided.length ? [`• ไม่อนุมัติ/ยกเลิก ${f.voided.length} งาน`] : []),
      ...(other > 0 ? [`• สถานะอื่น ${other} งาน`] : []),
      ...(f.cost ? [`• ค่าใช้จ่ายของงานชุดนี้ ${fmtBaht(f.cost)}`] : []),
      ...(f.scores.length ? [`• คะแนนประเมินของงานชุดนี้ เฉลี่ย ${(f.scores.reduce((a, b) => a + b, 0) / f.scores.length).toFixed(1)}/100 (${f.scores.length} ฉบับ)`] : []),
    ] : []),
    `อีกมุม: งานที่กดปิด${label}ทั้งหมด ${f.closed.length} งาน${f.carried ? ` (รวมงานที่แจ้งมาก่อนหน้า ${f.carried})` : ''}`,
  ];
}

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
  const f = periodFigures(c, since, new Date(now.getTime() + 60e3).toISOString());
  const allOpen = c.snap.tickets.filter((t) => STATUS_META[t.status]?.pending).length;
  const { mine } = myWorkGroups(user.role, c);
  const myCount = mine.reduce((n, g) => n + g.items.length, 0);
  const lines = [
    `📊 สรุป${label} (${fmtDate(sinceDay)}${period === 'today' ? '' : ` – ${fmtDate(now.toISOString())}`})`,
    ...figureLines(f, label, c),
    `งานค้างทั้งระบบตอนนี้ ${allOpen} งาน · รอคุณดำเนินการ ${myCount} งาน`,
  ];
  return text(lines.join('\n'), [
    { label: 'งานของฉัน', text: 'งานของฉัน' },
    ...(period !== 'today' ? [{ label: 'สรุปวันนี้', text: 'สรุปวันนี้' }] : []),
    ...(period !== 'week' ? [{ label: 'สรุปสัปดาห์นี้', text: 'สรุปสัปดาห์นี้' }] : []),
    ...(period !== 'month' ? [{ label: 'สรุปเดือนนี้', text: 'สรุปเดือนนี้' }] : []),
  ]);
}

/** สรุปของเดือนที่ระบุ (เช่น "สรุปเดือน 10") */
function summaryMonthMessage(c: Ctx, mr: MonthRange): LineMessage {
  const f = periodFigures(c, mr.since, mr.until);
  const lines = [`📊 สรุปเดือน${mr.label}`, ...figureLines(f, 'ในเดือนนี้', c), '',
    'ℹ️ ชุดบนนับตามวันที่แจ้ง ตรงกับหน้า Dashboard เมื่อเลือกเดือนเดียวกัน · กดปุ่มด้านล่างเพื่อดูเลขงานของแต่ละยอด'];
  const ym = mr.sinceDay.slice(0, 7);
  // ทุกตัวเลขกดดูรายการเลขงานได้ — สืบย้อนได้ว่ามาจากงานไหนบ้าง
  const drill = (g: FindGroup, label: string, n: number, show: string) => (n ? [{ label: clip(`${label} ${n}`, 20), data: pb({ a: 'find', g, m: ym }), display: `${show} เดือน${mr.label}` }] : []);
  return text(lines.join('\n'), [
    ...drill('all', 'แจ้งเข้า', f.created.length, 'ดูงานที่แจ้งเข้า'),
    ...drill('done', 'ปิดแล้ว', f.done.length, 'ดูงานที่ปิดแล้ว'),
    ...drill('open', 'ค้าง', f.open.length, 'ดูงานที่ค้าง'),
    ...drill('void', 'ยกเลิก', f.voided.length, 'ดูงานที่ไม่อนุมัติ/ยกเลิก'),
    ...drill('closedm', 'กดปิดในเดือน', f.closed.length, 'ดูงานที่กดปิด'),
    { label: 'แผนกที่แจ้งเยอะ', data: pb({ a: 'stats', dm: 'department', m: ym }), display: `แผนกที่แจ้งเยอะ เดือน${mr.label}` },
    { label: 'ประเภทงาน', data: pb({ a: 'stats', dm: 'category', m: ym }), display: `ประเภทงาน เดือน${mr.label}` },
  ]);
}

/* ─────────────────────────── การกระทำ (ผ่านกฎเดียวกับหน้าเว็บ) ─────────────────────────── */
/** ตรวจสิทธิ์ก่อนถามเหตุผล/ความเห็น — ไม่ให้พิมพ์ฟรีแล้วค่อยบอกว่าทำไม่ได้ (คืนข้อความ error หรือ null = ทำได้) */
async function decisionBlocker(d: BotDeps, user: StaffUser, no: string, decision: NonNullable<BotIntent['decision']>): Promise<string | null> {
  const t = await d.repo.getTicket(no);
  if (!t) return `ไม่พบงาน ${no}`;
  const can = (r: Role) => user.role === r || user.role === 'ADMIN';
  if (t.status === 'ITL_WAIT') {
    if (!can('ITL')) return `งาน ${no} รอ ITL ตรวจ — บัญชีของคุณ (${ROLE_LABEL[user.role]}) ทำรายการนี้ไม่ได้`;
    if (decision !== 'approve' && decision !== 'back_ico') return 'ขั้นนี้ ITL ทำได้แค่ อนุมัติ หรือ ตีกลับให้ ICO';
    return null;
  }
  if (t.status === 'ITM_WAIT') return can('ITM') ? null : `งาน ${no} รอ IT Manager อนุมัติ — บัญชีของคุณ (${ROLE_LABEL[user.role]}) ทำรายการนี้ไม่ได้`;
  return `งาน ${no} ตอนนี้ "${STATUS_META[t.status]?.label ?? t.status}" — ไม่ได้รออนุมัติ (อาจมีคนดำเนินการไปแล้ว)`;
}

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

/* ─────────────────────────── ค้นหา / แสดงรายการงาน ─────────────────────────── */
function findMessage(c: Ctx, group: FindGroup, query: string | null | undefined, base: string, user: StaffUser, mr?: MonthRange | null, keywords?: string[] | null): LineMessage {
  const s = (t: Ticket) => c.svc.get(t.ticket_no);
  const pending = (t: Ticket) => !!STATUS_META[t.status]?.pending;
  const test: Record<FindGroup, (t: Ticket) => boolean> = {
    waiting: (t) => ['ICO_WORK', 'ICO_FINAL'].includes(t.status) && isWaiting(c, s(t)?.work_status),
    itl: (t) => t.status === 'ITL_WAIT', itm: (t) => t.status === 'ITM_WAIT',
    mgr: (t) => t.status === 'OPEN' || t.status === 'MGR_WAIT', ico: (t) => t.status === 'ICO_WORK',
    final: (t) => t.status === 'ICO_FINAL', open: pending, urgent: (t) => pending(t) && isUrgent(t, s(t), c.now),
    done: (t) => t.status === 'DONE', void: (t) => t.status === 'REJECTED' || t.status === 'CANCELLED',
    closedm: (t) => t.status === 'DONE', all: () => true,
  };
  const q = (query ?? '').trim().toLowerCase();
  const terms = searchTerms({ query, keywords });
  const hit = (t: Ticket) => matchAny(haystack(t, s(t)), terms);
  // closedm = นับตามวันที่กดปิด · กลุ่มอื่นนับตามวันที่แจ้ง (ตรงกับบรรทัดในสรุปเดือน)
  const inMonth = (t: Ticket) => {
    if (!mr) return true;
    const at = group === 'closedm' ? closedAtOf(c, t) : t.request_date;
    return !!at && at >= mr.since && at < mr.until;
  };
  const list = c.snap.tickets.filter((t) => test[group](t) && hit(t) && inMonth(t))
    .sort((a, b) => group === 'done' || group === 'all' ? b.request_date.localeCompare(a.request_date) : stageStart(a).localeCompare(stageStart(b)));
  const cost = list.reduce((n, t) => n + (Number(s(t)?.repair_cost) || 0), 0);
  const basis = mr ? (group === 'closedm' ? ' (นับตามวันที่กดปิด)' : ' (นับตามวันที่แจ้ง)') : '';
  const title = `🔎 ${mr && group === 'all' ? 'งานที่แจ้ง' : FIND_LABEL[group]}${mr ? ` · เดือน${mr.label}` : ''}${basis}${q ? ` · "${query!.trim()}"` : ''} — ${list.length} งาน${cost ? ` · ค่าใช้จ่ายรวม ${fmtBaht(cost)}` : ''}`;
  if (!list.length) return text(`${title}\nไม่พบงานตามเงื่อนไขนี้`, [{ label: 'งานของฉัน', text: 'งานของฉัน' }]);
  const lines = [title, ''];
  const SHOW = 25;
  list.slice(0, SHOW).forEach((t, i) => {
    const w = wsOf(c, s(t)?.work_status);
    const parts = [clip(t.issue_detail, 36), `${t.requester_name} (${t.department})`];
    if (w) parts.push(`${w.icon ?? ''}${w.name_th}${s(t)?.work_status_note ? `: ${clip(s(t)?.work_status_note, 30)}` : ''}`.trim());
    else if (group === 'open' || group === 'all' || group === 'urgent' || group === 'done') parts.push(STATUS_META[t.status]?.short ?? t.status);
    if (pending(t)) parts.push(waitLabel(stageStart(t), c.now));
    if (group === 'closedm' || group === 'done') { const at = closedAtOf(c, t); if (at) parts.push(`ปิด ${fmtDate(at)}`); }
    if (Number(s(t)?.repair_cost) > 0) parts.push(fmtBaht(Number(s(t)?.repair_cost)));
    lines.push(`${i + 1}. ${t.ticket_no} · ${parts.join(' · ')}`);
  });
  if (list.length > SHOW) lines.push(`… อีก ${list.length - SHOW} งาน — ดูทั้งหมดในเว็บ ${portalUrl(base, user.role)}`);
  return text(lines.join('\n'), [
    ...list.slice(0, 10).map((t) => ({ label: t.ticket_no, data: pb({ a: 't', no: t.ticket_no }), display: t.ticket_no })),
    { label: 'งานของฉัน', text: 'งานของฉัน' },
  ]);
}

/* ─────────────────────────── สถิติ / จัดอันดับ ─────────────────────────── */
function statsMessage(c: Ctx, dim: StatDim, range: keyof typeof RANGE_LABEL, query: string | null | undefined, mr?: MonthRange | null): LineMessage {
  const since = mr ? mr.since : rangeStart(c.now, range);
  const until = mr ? mr.until : '9999';
  const s = (t: Ticket) => c.svc.get(t.ticket_no);
  const q = (query ?? '').trim().toLowerCase();
  // คำค้นใช้วิธีเดียวกับการค้นงาน (หลายคำ / ทนสะกดผิด) — ตัวเลขจัดอันดับจึงตรงกับรายการที่ค้นได้
  const terms = q ? searchTerms({ keywords: q.split(/\s+/) }) : [];
  const all = c.snap.tickets.filter((t) => t.request_date >= since && t.request_date < until).filter((t) => matchAny(haystack(t, s(t)), terms));
  const list = all.filter((t) => t.status !== 'REJECTED' && t.status !== 'CANCELLED');
  const voidedN = all.length - list.length;
  const key = (t: Ticket): string => {
    switch (dim) {
      case 'department': return t.department || '-';
      case 'category': return s(t)?.job_category || t.job_category || 'ยังไม่ระบุ';
      case 'requester': return t.requester_name || '-';
      case 'asset': return (s(t)?.asset_id || t.asset_id || '').trim().toUpperCase() || '(ไม่ระบุรหัส)';
      case 'staff': return s(t)?.staff_name || 'ยังไม่มีผู้รับ';
      case 'location': return t.location || '-';
    }
  };
  const m = new Map<string, { n: number; open: number; cost: number }>();
  for (const t of list) {
    const k = key(t);
    const v = m.get(k) ?? { n: 0, open: 0, cost: 0 };
    v.n++; if (STATUS_META[t.status]?.pending) v.open++; v.cost += Number(s(t)?.repair_cost) || 0;
    m.set(k, v);
  }
  const rows = [...m.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 10);
  const title = `📈 จัดอันดับตาม${DIM_LABEL[dim]} · ${mr ? `เดือน${mr.label}` : RANGE_LABEL[range]}${q ? ` · "${query!.trim()}"` : ''} (${list.length} งาน${voidedN ? ` · ไม่นับไม่อนุมัติ/ยกเลิก ${voidedN}` : ''})`;
  if (!rows.length) return text(`${title}\nไม่มีงานในช่วงนี้`);
  const lines = [title, ''];
  rows.forEach(([k, v], i) => lines.push(`${i + 1}. ${clip(k, 30)} — ${v.n} งาน${v.open ? ` (ค้าง ${v.open})` : ''}${v.cost ? ` · ${fmtBaht(v.cost)}` : ''}`));
  lines.push('', 'นับตามวันที่แจ้ง · ค่าใช้จ่าย = ของงานที่แจ้งในช่วงนี้');
  if (m.size > 10) lines.push(`… อีก ${m.size - 10} รายการ`);
  const q2 = (['department', 'category', 'asset'] as StatDim[]).filter((x) => x !== dim)
    .map((x) => ({ label: `ตาม${DIM_LABEL[x]}`, data: pb({ a: 'stats', dm: x, r: range, ...(mr ? { m: mr.sinceDay.slice(0, 7) } : {}) }), display: `จัดอันดับตาม${DIM_LABEL[x]} ${mr ? `เดือน${mr.label}` : RANGE_LABEL[range]}` }));
  return text(lines.join('\n'), [...q2, { label: 'งานของฉัน', text: 'งานของฉัน' }]);
}

/* ─────────────────────────── Gemini prompt ─────────────────────────── */
export const INTENT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['my_work', 'ticket', 'summary', 'decide', 'set_status', 'status_menu', 'help', 'answer', 'find', 'stats', 'analyze'] },
    month: { type: 'string', nullable: true },
    dimension: { type: 'string', enum: ['department', 'category', 'requester', 'asset', 'staff', 'location'], nullable: true },
    range: { type: 'string', enum: ['today', 'week', 'month', 'year', 'all'], nullable: true },
    group: { type: 'string', enum: ['waiting', 'itl', 'itm', 'mgr', 'ico', 'final', 'open', 'urgent', 'done', 'all'], nullable: true },
    query: { type: 'string', nullable: true },
    keywords: { type: 'array', items: { type: 'string' }, nullable: true },
    ticket_no: { type: 'string', nullable: true },
    decision: { type: 'string', enum: ['approve', 'back_ico', 'back_itl', 'cancel'], nullable: true },
    status_code: { type: 'string', nullable: true },
    note: { type: 'string', nullable: true },
    period: { type: 'string', enum: ['today', 'week', 'month'], nullable: true },
    answer: { type: 'string', nullable: true },
  },
  required: ['action'],
};

function aiPrompt(user: StaffUser, ws: WorkStatusMaster[], now: Date): string {
  const th = new Date(now.getTime() + 7 * 36e5);
  return [
    `วันนี้คือ ${th.getUTCDate()} ${TH_MONTHS[th.getUTCMonth()]} ${th.getUTCFullYear() + 543} (ค.ศ. ${th.toISOString().slice(0, 10)})`,
    'คุณคือผู้ช่วยตีความคำสั่งของแชตบอต "ICT Service Desk" สำหรับเจ้าหน้าที่ฝ่าย ICT ของบริษัท',
    `ผู้ใช้คนนี้คือ ${user.display_name} บทบาท ${user.role} (${ROLE_LABEL[user.role]})`,
    'หน้าที่: อ่านข้อความภาษาไทย/อังกฤษ แล้วตอบเป็น JSON ตาม schema เท่านั้น ห้ามแต่งข้อมูลงานเอง',
    'action:',
    '- my_work: ถามงานค้าง/งานของฉัน/มีอะไรต้องทำ (ภาพรวมของตัวเอง)',
    '- find: ถามว่า "งานไหน/เคสไหน/มีอะไรบ้าง" ของกลุ่มใดกลุ่มหนึ่ง หรือค้นตามแผนก/ผู้แจ้ง/รหัสทรัพย์สิน/อุปกรณ์',
    '    group: waiting=รอของ/รอ PR/รอใบเสนอราคา/รอผู้ขาย, itl=รอ ITL, itm=รอ IT Manager/รออนุมัติ, mgr=รอหัวหน้างาน, ico=ICO กำลังทำ,',
    '           final=อนุมัติแล้วรอปิดงาน, open=งานค้างทั้งหมด, urgent=ด่วน/เลยกำหนด, done=ปิดแล้ว, all=ทุกงาน (ค้นประวัติ)',
    '    query: คำค้นสั้นๆ ถ้ามี เช่น ชื่อแผนก "QS", ชื่อคน, รหัส "CP-HR-012", คำว่า "ปริ้นเตอร์" (ไม่มีให้เป็น null)',
    '    keywords: คำค้นหลายแบบที่น่าจะอยู่ในบันทึกงาน ทั้งไทย/อังกฤษ/คำย่อ/คำพ้อง (3-8 คำ สั้นๆ) เช่น',
    '      "เปลี่ยน UPS" → ["UPS","แบต","แบตเตอรี่","battery","สำรองไฟ"] · "ปริ้นเตอร์" → ["ปริ้น","พิมพ์","printer","หมึก"] · "เน็ตช้า" → ["เน็ต","internet","wifi","lan","network"]',
    '      ผู้ใช้มักพิมพ์ผิด/สะกดทับศัพท์ไม่ตรง ให้แก้เป็นคำที่ถูก + ใส่หลายรูปแบบการสะกด เช่น',
    '      "อแด็ปเตอ" → ["อะแดปเตอร์","แดปเตอร์","adapter","adaptor","สายชาร์จ","charger"] · "คีบอด" → ["คีย์บอร์ด","keyboard"] · "เม้า" → ["เมาส์","mouse"]',
    '    ถามหาเคสตามเรื่อง/อุปกรณ์ (เช่น "เคสเปลี่ยน UPS มีเคสไหน", "เคยเปลี่ยนแบตไหม") → find group all พร้อม keywords',
    '    ตัวอย่าง: "งานที่รอ PR เคสไหน" → find waiting · "แผนก QS มีงานค้างอะไร" → find open query "QS" · "CP-HR-012 เคยซ่อมไหม" → find all query "CP-HR-012"',
    '- ticket: ถามรายละเอียดหรือความคืบหน้าของงานใดงานหนึ่ง (ต้องมี ticket_no)',
    '- summary: ขอสรุปภาพรวม/ยอดค่าใช้จ่ายรวม (period = today | week | month ค่าเริ่มต้น today)',
    '- stats: ถาม "ใคร/แผนกไหน/อะไร/เครื่องไหน มากสุด/บ่อยสุด" หรือขอจัดอันดับ',
    '    dimension: department=แผนก, category=ประเภทงาน/อุปกรณ์, requester=ผู้แจ้ง, asset=เครื่อง/รหัสทรัพย์สิน, staff=เจ้าหน้าที่ผู้ทำ, location=สถานที่',
    '    range: today | week | month | year | all (ค่าเริ่มต้น month) · query: กรองเพิ่ม ถ้ามี',
    '    ตัวอย่าง: "แผนกไหนแจ้งเยอะสุดเดือนนี้" → stats department month · "ปีนี้เสียอะไรบ่อยสุด" → stats category year · "เครื่องไหนซ่อมบ่อย" → stats asset all',
    '- decide: สั่งอนุมัติ/ตีกลับ/ยกเลิกงาน (ต้องมี ticket_no และ decision; ตีกลับ/ยกเลิก ใส่เหตุผลใน note ถ้ามี)',
    '- set_status: สั่งอัปเดตสถานะหน้างาน (ต้องมี ticket_no และ status_code จากรายการด้านล่าง; รายละเอียดเพิ่มเติม เช่น เลข PR ใส่ note)',
    '- status_menu: อยากอัปเดตสถานะแต่ไม่ระบุว่าเป็นสถานะอะไร (ต้องมี ticket_no)',
    '- analyze: คำถามที่ต้องอ่านและวิเคราะห์ข้อมูลงาน เช่น "ทำไม…", แนวโน้ม, ปัญหาที่เจอบ่อยและสาเหตุ, เปรียบเทียบเดือน, ควรปรับปรุงอะไร,',
    '    อธิบาย/เล่าเรื่องงานหลายเคส, หาเคสที่คล้ายกัน, คำแนะนำจากประวัติงาน (ใส่ month/range/query ถ้าระบุช่วงหรือหัวข้อ)',
    '    ถ้าคำถามระบุเลขงานเดียว ให้ใช้ ticket · ถามจำนวน/รายการตรงๆ ใช้ find/stats/summary',
    '- help: ถามวิธีใช้งาน',
    '- answer: ทักทาย/ขอบคุณ/คำถามทั่วไปที่ไม่ต้องใช้ข้อมูลงาน → ตอบสั้นๆ สุภาพ ภาษาไทย ใน answer (ไม่เกิน 2 ประโยค ห้ามเดาข้อมูลงาน)',
    'month: ถ้าถามถึงเดือนใดเดือนหนึ่ง ใส่ "YYYY-MM" เป็นปี ค.ศ. เช่น "เดือน 10" / "ตุลา" / "ต.ค. 69" → ปีนี้หรือปีที่ผ่านมาล่าสุด เช่น "2026-10"',
    '    (ห้ามใส่เดือนไว้ใน query) · "งานเดือน 10" → find group all month "2026-10" · "สรุปเดือน 11" → summary month "2026-11"',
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
    '• ถามหางาน เช่น "งานที่รอ PR เคสไหน", "แผนก QS มีงานค้างอะไร", "CP-HR-012 เคยซ่อมไหม"',
    '• ถามสถิติ เช่น "แผนกไหนแจ้งเยอะสุดเดือนนี้", "ปีนี้เสียอะไรบ่อยสุด", "เครื่องไหนซ่อมบ่อย"',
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
    case 'summary': {
      const c = await loadCtx(d);
      const mr = monthRange(it.month);
      return [mr ? summaryMonthMessage(c, mr) : summaryMessage(user, c, it.period ?? 'today')];
    }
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
    case 'analyze': {
      // ไม่มี Gemini ฝั่งเซิร์ฟเวอร์ → สรุปตัวเลขแทน
      const c = await loadCtx(d);
      const mr = monthRange(it.month);
      return [mr ? summaryMonthMessage(c, mr) : summaryMessage(user, c, 'month')];
    }
    case 'stats':
    case 'find': {
      const c = await loadCtx(d);
      let q = it.query ?? null;
      let mr = monthRange(it.month);
      if (!mr && q) { const x = monthFromText(q, c.now); if (x.month) { mr = monthRange(x.month); q = x.rest || null; } }
      if (it.action === 'stats') {
        const dim = (it.dimension && it.dimension in DIM_LABEL ? it.dimension : 'department') as StatDim;
        const r = (it.range && it.range in RANGE_LABEL ? it.range : 'month') as keyof typeof RANGE_LABEL;
        return [statsMessage(c, dim, r, q, mr)];
      }
      // ระบุเดือนแต่ไม่ระบุกลุ่ม → ทุกงานของเดือนนั้น
      // มีคำค้นแต่ไม่ระบุกลุ่ม → ค้นทุกงาน (รวมที่ปิดแล้ว) · ระบุเดือนอย่างเดียว → ทุกงานของเดือนนั้น
      const hasTerms = searchTerms({ query: q, keywords: it.keywords }).length > 0;
      const g = (it.group && it.group in FIND_LABEL ? it.group : mr || hasTerms ? 'all' : 'open') as FindGroup;
      return [findMessage(c, g, q, d.baseUrl, user, mr, it.keywords)];
    }
    default:
      return [text('ขออภัยครับ ไม่เข้าใจคำสั่ง ลองพิมพ์ "ช่วยเหลือ"')];
  }
}

const askReason = (no: string, dec: NonNullable<BotIntent['decision']>) => dec === 'approve'
  ? text(`พิมพ์ความเห็นประกอบการอนุมัติ ${no} ได้เลยครับ (ภายใน 10 นาที)\nความเห็นจะแสดงในใบงานและการ์ดของผู้อนุมัติคนถัดไป`, [
    { label: 'อนุมัติเลย ไม่ใส่ความเห็น', data: pb({ a: 'dec', no, d: 'approve' }), display: `อนุมัติ ${no}` },
    { label: 'ยกเลิก', data: pb({ a: 'no' }), display: 'ยกเลิก' },
  ])
  : text(`พิมพ์เหตุผลที่จะ${DECISION_TH[dec]} ${no} ได้เลยครับ (ภายใน 10 นาที)`, [{ label: 'ยกเลิก', data: pb({ a: 'no' }), display: 'ยกเลิก' }]);

const fail = (e: unknown) => {
  if (!(e instanceof W.WorkflowError)) console.error('[bot]', e);
  const m = e instanceof W.WorkflowError ? e.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่ หรือทำในเว็บ';
  return text(`⚠️ ${m}`, [{ label: 'งานของฉัน', text: 'งานของฉัน' }]);
};

/* ─────────────────────────── Gemini อ่านข้อมูลจริงแล้วอธิบาย ─────────────────────────── */
const EXPLAIN_SYSTEM = [
  'คุณคือผู้ช่วยของทีม ICT (แผนกไอที) ของบริษัท NISSEI ตอบเจ้าหน้าที่ทางแชต LINE',
  'กติกา:',
  '- ใช้เฉพาะข้อมูลในส่วน "ข้อมูล" ที่ระบบดึงมาจากฐานข้อมูล ห้ามแต่งตัวเลข ชื่อ วันที่ หรือเลขงานที่ไม่มีในข้อมูล',
  '- ถ้าข้อมูลไม่พอตอบ ให้บอกตรงๆ ว่าข้อมูลไม่พอ และบอกว่าควรดูอะไรเพิ่ม',
  '- ตอบตรงประเด็นทันที ห้ามทักทาย ห้ามขึ้นต้นด้วย "เรียน…" หรือ "ทีม ICT ขอแจ้ง…" ห้ามลงท้ายด้วยคำแนะนำทั่วไปที่ไม่มีข้อมูลรองรับ',
  '- ภาษาไทยกระชับแบบเพื่อนร่วมทีม ไม่เกิน 10 บรรทัด บรรทัดแรกคือคำตอบหลัก (เช่น "มี 3 เคส" / "ไม่พบเคส…")',
  '- ถามหาเคส: ลิสต์ทีละเคส 1 บรรทัด = เลขงาน · อาการสั้นๆ → สิ่งที่ทำ · สถานะ/ค่าใช้จ่าย/วันที่ เรียงใหม่→เก่า',
  '- พิจารณาความหมาย ไม่ใช่แค่คำตรงตัว (เช่น "เปลี่ยน UPS" รวมเคสแบต UPS เสื่อม / ส่งซ่อม UPS)',
  '- อ้างเลขงาน (ICT-YYMM-N) เมื่อพูดถึงเคส · ตัวเงินใช้ ฿ · วันที่แบบไทย',
  '- ห้ามใช้ markdown (ไม่มี **, #, ตาราง) เพราะแสดงใน LINE — ใช้ • ขึ้นต้นรายการได้',
  '- ถ้าเห็นประเด็นที่ควรระวัง (งานค้างนาน เลยกำหนด ค่าใช้จ่ายสูง เสียซ้ำเครื่องเดิม) ชี้ให้เห็นสั้นๆ',
].join('\n');

/** ข้อมูลงานแบบย่อ 1 บรรทัดต่องาน สำหรับให้ Gemini วิเคราะห์ */
function datasetContext(c: Ctx, it: BotIntent): string {
  const s = (t: Ticket) => c.svc.get(t.ticket_no);
  const mr = monthRange(it.month);
  const rangeKey = (it.range && it.range in RANGE_LABEL ? it.range : searchTerms(it).length ? 'all' : 'year') as keyof typeof RANGE_LABEL;
  const since = mr ? mr.since : rangeStart(c.now, rangeKey);
  const until = mr ? mr.until : '9999';
  const q = (it.query ?? '').trim().toLowerCase();
  const terms = searchTerms(it);
  const surveyOf = new Map(c.snap.surveys.map((x) => [x.ticket_no, x.score_total]));
  const inRange = c.snap.tickets.filter((t) => t.request_date >= since && t.request_date < until)
    .sort((a, b) => b.request_date.localeCompare(a.request_date));
  let rows = inRange.filter((t) => matchAny(haystack(t, s(t)), terms));
  // คำค้นไม่ตรงเลย → ส่งทั้งช่วงเวลาให้ AI พิจารณาจากความหมายเอง (เช่น "เปลี่ยน UPS" กับ "แบต UPS เสื่อม")
  const noHit = terms.length > 0 && rows.length === 0;
  if (noHit) rows = inRange;
  const shown = rows.slice(0, 250);
  const lines = shown.map((t) => {
    const sv = s(t); const w = wsOf(c, sv?.work_status);
    return [
      t.ticket_no, t.request_date.slice(0, 10), t.department, t.requester_name, sv?.job_category || t.job_category || '-',
      STATUS_META[t.status]?.short ?? t.status, w ? `${w.name_th}${sv?.work_status_note ? ':' + clip(sv.work_status_note, 40) : ''}` : '-',
      sv?.repair_cost ? `฿${sv.repair_cost}` : '-', (sv?.asset_id || t.asset_id || '-'),
      `อาการ:${clip(t.issue_detail, 80)}`, `แก้ไข:${clip(sv?.action_detail || sv?.close_summary, 80)}`,
      sv?.staff_name ? `ผู้ทำ:${sv.staff_name}` : '', t.required_date ? `ต้องการ:${t.required_date}` : '',
      surveyOf.get(t.ticket_no) != null ? `ประเมิน:${surveyOf.get(t.ticket_no)}` : '',
      STATUS_META[t.status]?.pending ? `ค้างมา:${waitLabel(stageStart(t), c.now)}` : '',
    ].filter(Boolean).join(' | ');
  });
  const th = new Date(c.now.getTime() + 7 * 36e5);
  return [
    noHit ? `หมายเหตุ: คำค้น (${terms.join(', ')}) ไม่ตรงตัวอักษรกับงานใด — ข้อมูลด้านล่างคือทุกงานในช่วงเวลา ให้คัดเฉพาะเคสที่เกี่ยวข้องตามความหมาย` : terms.length ? `กรองด้วยคำค้น: ${terms.join(', ')}` : '',
    `วันนี้: ${th.toISOString().slice(0, 10)} · ช่วงข้อมูล: ${mr ? `เดือน${mr.label}` : RANGE_LABEL[rangeKey]}${q ? ` · กรองคำ "${it.query}"` : ''}`,
    `จำนวนงาน: ${rows.length}${rows.length > shown.length ? ` (แสดงล่าสุด ${shown.length})` : ''}`,
    'คอลัมน์: เลขงาน | วันที่แจ้ง | แผนก | ผู้แจ้ง | ประเภท | สถานะ | สถานะหน้างาน | ค่าใช้จ่าย | รหัสทรัพย์สิน | อาการ | การแก้ไข | …',
    ...lines,
  ].join('\n');
}

/** รายละเอียดเต็มของงานเดียว (รวมประวัติการทำงาน) */
function ticketContext(c: Ctx, no: string): string {
  const t = c.snap.tickets.find((x) => x.ticket_no === no);
  if (!t) return `ไม่พบงาน ${no}`;
  const sv = c.svc.get(no); const w = wsOf(c, sv?.work_status);
  const logs = c.snap.logs.filter((l) => l.ticket_no === no).sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-15)
    .map((l) => `${l.created_at.slice(0, 16).replace('T', ' ')} ${l.action_by ?? ''} [${l.step_name}/${l.status}] ${clip(l.comment, 140)}`);
  return [
    `เลขงาน ${no} · สถานะ ${STATUS_META[t.status]?.label ?? t.status} · รอมาแล้ว ${waitLabel(stageStart(t), c.now)}`,
    `ผู้แจ้ง ${t.requester_name} (${t.department}) · สถานที่ ${t.location} · แจ้ง ${t.request_date.slice(0, 10)} · ต้องการ ${t.required_date ?? '-'}`,
    `อาการ: ${t.issue_detail}`,
    sv ? `ผู้ทำ ${sv.staff_name ?? '-'} · ประเภท ${sv.job_category ?? '-'} · ความเร่งด่วน ${sv.priority ?? '-'} · ทรัพย์สิน ${sv.asset_id ?? t.asset_id ?? '-'}` : 'ยังไม่มีการบันทึกงาน',
    sv?.inspection_detail ? `ตรวจพบ: ${sv.inspection_detail}` : '', sv?.action_detail ? `การแก้ไข: ${sv.action_detail}` : '',
    sv?.spare_parts_detail ? `อะไหล่: ${sv.spare_parts_detail}` : '', sv?.repair_cost ? `ค่าใช้จ่าย ฿${sv.repair_cost}` : '',
    w ? `สถานะหน้างาน: ${w.name_th}${sv?.work_status_note ? ' — ' + sv.work_status_note : ''}` : '',
    t.itl_comment ? `ความเห็น ITL: ${t.itl_comment}` : '', t.itm_comment ? `ความเห็น IT Manager: ${t.itm_comment}` : '',
    logs.length ? `ประวัติ:\n${logs.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

const msgText = (m: LineMessage) => (typeof m.text === 'string' ? m.text : typeof m.altText === 'string' ? m.altText : '');

/** แปลคำถาม → ดึงข้อมูลจริง → ให้ Gemini อธิบาย (ถ้าเรียก Gemini ไม่ได้ ตอบด้วยข้อมูลอย่างเดียว) */
async function answerWithAI(d: BotDeps, user: StaffUser, question: string, lineUserId: string): Promise<LineMessage[]> {
  const ai = d.ai!;
  const c = await loadCtx(d);
  let it: BotIntent;
  try { it = (await ai.json(aiPrompt(user, c.ws, c.now), question, INTENT_SCHEMA)) as BotIntent; }
  catch (e) { console.error('[bot] Gemini แปลคำถามไม่สำเร็จ', e); return [text('ขออภัยครับ ตอนนี้ตีความข้อความไม่ได้ ลองพิมพ์ "งานของฉัน" หรือ "ช่วยเหลือ"', [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]; }
  // เปลี่ยนข้อมูล / เมนู / ทักทาย → ทำตามปกติ (มีการ์ดยืนยันอยู่แล้ว ไม่ต้องให้ AI อธิบาย)
  if (['decide', 'set_status', 'status_menu', 'help', 'answer'].includes(it.action)) return run(d, user, it, lineUserId);

  const msgs = it.action === 'analyze' ? [] : await run(d, user, it, lineUserId);
  const no = normTicketNo(it.ticket_no);
  const searching = it.action === 'find' && searchTerms(it).length > 0;
  const context = it.action === 'analyze' || searching ? datasetContext(c, searching && !it.range ? { ...it, range: 'all' } : it)
    : it.action === 'ticket' && no ? ticketContext(c, no)
      : msgs.map(msgText).filter(Boolean).join('\n\n');
  let explain = '';
  try {
    explain = await ai.write(EXPLAIN_SYSTEM, [
      `ผู้ถาม: ${user.display_name} (${ROLE_LABEL[user.role]})`, `คำถาม: ${question}`, '', 'ข้อมูล:', context,
    ].join('\n'));
  } catch (e) { console.error('[bot] Gemini อธิบายไม่สำเร็จ', e); }
  if (!explain) return msgs.length ? msgs : [text('ขออภัยครับ ตอนนี้วิเคราะห์ข้อมูลไม่ได้ ลองใหม่อีกครั้ง')];
  // ตอบข้อความเดียว: ใช้คำอธิบายของ AI แทนรายการเดิม (เนื้อหาซ้ำกัน) แต่เก็บปุ่มลัดของรายการไว้ (กดดูเคสได้)
  // การ์ดเคสที่มีปุ่มอนุมัติ/ตีกลับ ยังส่งตามไป เพราะกดทำรายการได้ — การ์ดดูอย่างเดียวเปลี่ยนเป็นปุ่ม "ดูการ์ดงาน"
  const first = msgs[0] as (LineMessage & { quickReply?: unknown }) | undefined;
  const quickReply = first?.quickReply ?? { items: [{ type: 'action', action: { type: 'message', label: 'งานของฉัน', text: 'งานของฉัน' } }] };
  const answer: LineMessage = { type: 'text', text: `🤖 ${explain}`.slice(0, 4900), quickReply };
  if (it.action === 'ticket' && first && first.type === 'flex') {
    if (JSON.stringify(first).includes('a=dec')) return [answer, first];
    if (no) answer.quickReply = { items: [
      { type: 'action', action: { type: 'postback', label: 'ดูการ์ดงาน', data: pb({ a: 't', no }), displayText: no } },
      ...((first.quickReply as { items?: unknown[] } | undefined)?.items ?? []),
    ].slice(0, 13) };
  }
  return [answer];
}

/* ═══════════════════════ โหมดเลขา (Gemini เรียกเครื่องมือค้นข้อมูลเองได้หลายรอบ) ═══════════════════════
 * คำถามอิสระ → Gemini เลือกเครื่องมือ (ค้นงาน / เปิดดูเคส / สถิติ / สรุป / งานค้าง) → ระบบดึงข้อมูลจริงจาก Supabase
 * → Gemini อ่านผล แล้วเรียกเครื่องมือต่อหรือสรุปคำตอบ (สูงสุด AGENT_ROUNDS รอบ)
 * การเปลี่ยนข้อมูล (อนุมัติ/ตีกลับ/อัปเดตสถานะ) Gemini ทำเองไม่ได้ — ได้แค่ "เสนอ" แล้วระบบส่งการ์ดให้ผู้ใช้กดยืนยัน
 * จำบทสนทนาล่าสุด (ตาราง bot_chat — migration 012) เพื่อถามต่อได้ เช่น "แล้วเคสแรกใครทำ"
 */
const AGENT_ROUNDS = 5;
const GROUP_ENUM = Object.keys(FIND_LABEL);
const DIM_ENUM = Object.keys(DIM_LABEL);
const RANGE_ENUM = Object.keys(RANGE_LABEL);

export const AGENT_TOOLS = [
  {
    name: 'search_tickets',
    description: 'ค้นหางานแจ้งซ่อม ICT จากฐานข้อมูล (รวมงานที่ปิดแล้ว) คืนรายการแบบย่อ 1 บรรทัดต่องาน เรียงใหม่→เก่า · ใช้เมื่อถามหาเคส/รายการงาน/ประวัติอุปกรณ์/งานของคนหรือแผนก',
    parameters: {
      type: 'OBJECT',
      properties: {
        keywords: { type: 'ARRAY', items: { type: 'STRING' }, description: 'คำค้นหลายแบบ (ไทย/อังกฤษ/คำพ้อง/แก้คำสะกดผิดแล้ว) ตรงคำใดคำหนึ่งก็นับ ค้นในอาการ การตรวจพบ การแก้ไข อะไหล่ สรุปปิดงาน หมายเหตุ รหัสทรัพย์สิน' },
        status: { type: 'STRING', enum: GROUP_ENUM, description: 'กลุ่มสถานะ: all=ทุกงาน(ค่าเริ่มต้นเมื่อค้นประวัติ) open=ยังไม่ปิด waiting=รอของ/PR itl=รอITL itm=รอIT Manager mgr=รอหัวหน้างาน ico=ICOกำลังทำ final=อนุมัติแล้วรอปิด urgent=ด่วน/เลยกำหนด done=ปิดแล้ว' },
        month: { type: 'STRING', description: 'เดือน YYYY-MM (ค.ศ.) ถ้าถามเดือนใดเดือนหนึ่ง' },
        range: { type: 'STRING', enum: RANGE_ENUM, description: 'ช่วงเวลาที่แจ้ง (ค่าเริ่มต้น all)' },
        department: { type: 'STRING', description: 'แผนกผู้แจ้ง (บางส่วนของชื่อก็ได้)' },
        person: { type: 'STRING', description: 'ชื่อผู้แจ้งหรือเจ้าหน้าที่ผู้ทำ (บางส่วนของชื่อก็ได้)' },
        limit: { type: 'INTEGER', description: 'จำนวนสูงสุด (ค่าเริ่มต้น 25 สูงสุด 60)' },
      },
    },
  },
  {
    name: 'get_ticket',
    description: 'เปิดดูงานทีละเคสแบบละเอียด: ผู้แจ้ง อาการ การตรวจพบ การแก้ไข อะไหล่ ค่าใช้จ่าย สถานะหน้างาน ความเห็น ITL/IT Manager ประวัติการทำงาน แชตในทีม และผลประเมิน',
    parameters: { type: 'OBJECT', properties: { ticket_no: { type: 'STRING', description: 'เลขงาน เช่น ICT-2612-3 หรือ 2612-3' } }, required: ['ticket_no'] },
  },
  {
    name: 'stats',
    description: 'จัดอันดับ/นับจำนวนงานตามมิติ (แผนก ประเภทงาน ผู้แจ้ง รหัสทรัพย์สิน เจ้าหน้าที่ สถานที่) พร้อมจำนวนค้างและค่าใช้จ่ายรวม',
    parameters: {
      type: 'OBJECT',
      properties: {
        dimension: { type: 'STRING', enum: DIM_ENUM },
        month: { type: 'STRING', description: 'YYYY-MM ถ้าระบุเดือน' },
        range: { type: 'STRING', enum: RANGE_ENUM, description: 'ค่าเริ่มต้น month' },
        keywords: { type: 'ARRAY', items: { type: 'STRING' }, description: 'กรองเฉพาะงานที่มีคำเหล่านี้ (ถ้ามี)' },
      },
      required: ['dimension'],
    },
  },
  {
    name: 'summary',
    description: 'ตัวเลขสรุปภาพรวม: งานเข้าใหม่ ปิดงาน ค่าใช้จ่ายรวม งานค้าง คะแนนประเมินเฉลี่ย',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', enum: ['today', 'week', 'month'], description: 'ช่วงปัจจุบัน' },
        month: { type: 'STRING', description: 'YYYY-MM ถ้าถามเดือนที่ผ่านมา' },
      },
    },
  },
  {
    name: 'my_work',
    description: 'งานที่รอผู้ถามดำเนินการตามบทบาท (ด่วน → ถูกตีกลับ → รอเรา) และจำนวนงานที่รอคนอื่น',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'show_ticket_card',
    description: 'แนบการ์ดงานให้ผู้ใช้กด (มีปุ่มเปิดเว็บ และปุ่มอนุมัติ/ตีกลับถ้าผู้ถามมีสิทธิ์) ใช้เมื่อผู้ใช้อยากดูการ์ด หรือคำตอบเน้นเคสเดียวที่ผู้ถามต้องดำเนินการ',
    parameters: { type: 'OBJECT', properties: { ticket_no: { type: 'STRING' } }, required: ['ticket_no'] },
  },
  {
    name: 'propose_action',
    description: 'เสนอการเปลี่ยนข้อมูล (อนุมัติ/ตีกลับ/ยกเลิก/อัปเดตสถานะหน้างาน) — ระบบจะส่งการ์ดให้ผู้ใช้กดยืนยันเอง ห้ามบอกว่าทำสำเร็จแล้ว',
    parameters: {
      type: 'OBJECT',
      properties: {
        kind: { type: 'STRING', enum: ['decide', 'set_status'] },
        ticket_no: { type: 'STRING' },
        decision: { type: 'STRING', enum: ['approve', 'back_ico', 'back_itl', 'cancel'] },
        status_code: { type: 'STRING', description: 'รหัสสถานะหน้างาน (ดูรายการในคำแนะนำ)' },
        note: { type: 'STRING', description: 'เหตุผล/ความเห็น/หมายเหตุ ถ้าผู้ใช้ให้มา' },
      },
      required: ['kind', 'ticket_no'],
    },
  },
];

function agentSystem(user: StaffUser, c: Ctx): string {
  const th = new Date(c.now.getTime() + 7 * 36e5);
  const open = c.snap.tickets.filter((t) => STATUS_META[t.status]?.pending).length;
  const first = c.snap.tickets.reduce((m, t) => (t.request_date < m ? t.request_date : m), '9999');
  return [
    'คุณคือ "เลขา ICT" ผู้ช่วยประจำทีม ICT (แผนกไอที) บริษัท NISSEI — เหมือนบรรณารักษ์ที่รู้ทุกเคสในระบบแจ้งซ่อม',
    `ผู้คุยด้วยตอนนี้: ${user.display_name} บทบาท ${ROLE_LABEL[user.role]} (${user.role})`,
    `วันนี้: ${th.getUTCDate()} ${TH_MONTHS[th.getUTCMonth()]} ${th.getUTCFullYear() + 543} (ค.ศ. ${th.toISOString().slice(0, 10)}) · ในระบบมีงาน ${c.snap.tickets.length} งาน (ค้าง ${open}) ตั้งแต่ ${first.slice(0, 10)}`,
    '',
    'วิธีทำงาน:',
    '- ทุกคำถามเกี่ยวกับงาน/ตัวเลข/คน/อุปกรณ์ ต้องเรียกเครื่องมือดึงข้อมูลก่อนตอบเสมอ ห้ามตอบจากความจำหรือเดา',
    '- ค้นไม่เจอให้ลองใหม่ด้วยคำค้นอื่น (คำพ้อง/อังกฤษ/สะกดอื่น) หรือขยายช่วงเวลาเป็น all ก่อนสรุปว่า "ไม่พบ"',
    '- ถ้าคำถามต้องการรายละเอียดเคส (ใครทำ แก้อย่างไร ใช้เงินเท่าไร ใช้เวลากี่วัน) ให้ get_ticket เคสที่เกี่ยวข้อง (ไม่เกิน 5 เคส)',
    '- ถามต่อจากบทสนทนาก่อนหน้า (เช่น "เคสแรก", "อันนั้น", "ใครทำ") ให้ดูจากประวัติการคุยด้านล่าง',
    '- สั่งอนุมัติ/ตีกลับ/ยกเลิก/อัปเดตสถานะ → ใช้ propose_action เท่านั้น (ระบบส่งการ์ดยืนยัน) แล้วบอกผู้ใช้ให้กดยืนยันในการ์ด',
    '- คำทักทาย/ขอบคุณ ตอบสั้นๆ ได้เลยไม่ต้องเรียกเครื่องมือ',
    '',
    'สไตล์คำตอบ (แสดงใน LINE):',
    '- ตอบตรงประเด็นแบบเลขาที่รู้งาน ภาษาไทยกระชับ เป็นกันเอง ห้ามทักทายยาว ห้ามขึ้นต้น "เรียน…"',
    '- บรรทัดแรก = คำตอบหลัก (เช่น "มี 2 เคสครับ" / "ICT-2612-3 ตอนนี้รอ IT Manager อนุมัติ 2 วันแล้ว")',
    '- รายการเคส: 1 บรรทัดต่อเคส ขึ้นต้นด้วย • เลขงาน · อาการสั้น → สิ่งที่ทำ · สถานะ/ค่าใช้จ่าย/วันที่',
    '- ตัวเลขจากเครื่องมือ summary/stats ให้ยกมาครบพร้อมคำอธิบายกำกับเดิม (เช่น "แจ้งเข้าในเดือน" กับ "ปิดในเดือน" เป็นคนละฐาน) ห้ามตัดค่าใช้จ่ายทิ้ง ห้ามเปลี่ยนชื่อหัวข้อจนความหมายเพี้ยน',
    '- ถามว่างานค้าง "ขั้นไหน/ติดที่ใคร" → ใช้ search_tickets status=open (ใส่เดือน/ช่วงถ้าถามต่อจากสรุปเดือน) แล้วจัดกลุ่มตามขั้น เรียงตาม flow: คำขอใหม่/รอหัวหน้า → ICO ดำเนินการ (ระบุถ้ารอของ/PR) → รอ ITL → รอ IT MGR → อนุมัติแล้วรอปิด · แต่ละกลุ่มบอกจำนวน แล้วตามด้วยเลขงาน อาการสั้น ค้างกี่วัน และจำนวนรวมทุกกลุ่มต้องเท่ากับจำนวนค้างทั้งหมด',
    '- ไม่เกิน ~15 บรรทัด ห้ามใช้ markdown (**, #, ตาราง) · เงินใช้ ฿ · วันที่แบบไทยสั้น (5 ธ.ค. 69)',
    '- ห้ามแต่งตัวเลข ชื่อ วันที่ เลขงาน ที่ไม่ได้มาจากผลของเครื่องมือ · ข้อมูลไม่พอให้บอกตรงๆ',
    '- ถ้าเห็นประเด็นที่ผู้ถามควรรู้ (เลยกำหนด ค้างนาน เสียซ้ำเครื่องเดิม ค่าใช้จ่ายสูงผิดปกติ) เติมท้าย 1 บรรทัด ขึ้นต้นด้วย "💡"',
    '',
    'รหัสสถานะหน้างานที่ใช้กับ propose_action set_status:',
    ...c.ws.filter((w) => w.is_active !== false).map((w) => `- ${w.code} = ${w.name_th}`),
  ].join('\n');
}

/** ผลของเครื่องมือแต่ละตัว (ข้อความย่อสำหรับให้ Gemini อ่าน) */
async function runTool(
  d: BotDeps, user: StaffUser, c: Ctx, lineUserId: string, name: string, a: Record<string, unknown>,
  attach: LineMessage[], seen: Set<string>,
): Promise<string> {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : null);
  switch (name) {
    case 'search_tickets': {
      const s = (t: Ticket) => c.svc.get(t.ticket_no);
      const g = (str(a.status) && (a.status as string) in FIND_LABEL ? a.status : 'all') as FindGroup;
      const mr = monthRange(str(a.month));
      const since = mr ? mr.since : rangeStart(c.now, (str(a.range) && (a.range as string) in RANGE_LABEL ? a.range : 'all') as keyof typeof RANGE_LABEL);
      const until = mr ? mr.until : '9999';
      const terms = searchTerms({ keywords: arr(a.keywords) });
      const dept = str(a.department)?.toLowerCase(); const person = str(a.person)?.toLowerCase();
      const pending = (t: Ticket) => !!STATUS_META[t.status]?.pending;
      const groupTest: Record<FindGroup, (t: Ticket) => boolean> = {
        waiting: (t) => ['ICO_WORK', 'ICO_FINAL'].includes(t.status) && isWaiting(c, s(t)?.work_status),
        itl: (t) => t.status === 'ITL_WAIT', itm: (t) => t.status === 'ITM_WAIT',
        mgr: (t) => t.status === 'OPEN' || t.status === 'MGR_WAIT', ico: (t) => t.status === 'ICO_WORK',
        final: (t) => t.status === 'ICO_FINAL', open: pending, urgent: (t) => pending(t) && isUrgent(t, s(t), c.now),
        done: (t) => t.status === 'DONE', void: (t) => t.status === 'REJECTED' || t.status === 'CANCELLED',
        closedm: (t) => t.status === 'DONE', all: () => true,
      };
      const list = c.snap.tickets
        .filter((t) => t.request_date >= since && t.request_date < until && groupTest[g](t))
        .filter((t) => !dept || t.department.toLowerCase().includes(dept))
        .filter((t) => !person || [t.requester_name, s(t)?.staff_name].some((v) => fold(String(v ?? '')).includes(fold(person))))
        .filter((t) => matchAny(haystack(t, s(t)), terms))
        .sort((x, y) => y.request_date.localeCompare(x.request_date));
      const lim = Math.min(Math.max(Number(a.limit) || 25, 1), 60);
      const surveyOf = new Map(c.snap.surveys.map((x) => [x.ticket_no, x.score_total]));
      const rows = list.slice(0, lim).map((t) => {
        const sv = s(t); const w = wsOf(c, sv?.work_status);
        seen.add(t.ticket_no);
        return [t.ticket_no, t.request_date.slice(0, 10), `${t.requester_name}(${t.department})`, sv?.job_category || t.job_category || '-',
          STATUS_META[t.status]?.short ?? t.status, w ? w.name_th : '', sv?.repair_cost ? `฿${sv.repair_cost}` : '',
          sv?.asset_id || t.asset_id || '', `อาการ:${clip(t.issue_detail, 70)}`, sv?.action_detail || sv?.close_summary ? `แก้:${clip(sv?.action_detail || sv?.close_summary, 70)}` : '',
          sv?.staff_name ? `ผู้ทำ:${sv.staff_name}` : '', sv?.finish_date ? `เสร็จ:${sv.finish_date}` : '',
          surveyOf.get(t.ticket_no) != null ? `ประเมิน:${surveyOf.get(t.ticket_no)}` : '',
          pending(t) ? `ค้าง:${waitLabel(stageStart(t), c.now)}` : ''].filter(Boolean).join(' | ');
      });
      return `พบ ${list.length} งาน${list.length > lim ? ` (แสดง ${lim})` : ''}${terms.length ? ` · คำค้น: ${terms.join(', ')}` : ''}\n${rows.join('\n') || '(ไม่มี)'}`;
    }
    case 'get_ticket': {
      const no = normTicketNo(str(a.ticket_no));
      if (!no) return 'เลขงานไม่ถูกต้อง';
      seen.add(no);
      const base = ticketContext(c, no);
      const sv = c.snap.surveys.find((x) => x.ticket_no === no);
      const chat = c.snap.logs.filter((l) => l.ticket_no === no && (l.status === 'COMMENT' || l.status === 'INTERNAL_NOTE')).slice(-8)
        .map((l) => `${l.created_at.slice(0, 16).replace('T', ' ')} ${l.action_by ?? ''}: ${clip(l.comment, 160)}`);
      return [base, chat.length ? `แชตในทีม:\n${chat.join('\n')}` : '', sv ? `ผลประเมิน: ${sv.score_total}/100${sv.comment ? ` · ความเห็นผู้แจ้ง: ${clip(sv.comment, 160)}` : ''}` : ''].filter(Boolean).join('\n');
    }
    case 'stats': {
      const dim = (str(a.dimension) && (a.dimension as string) in DIM_LABEL ? a.dimension : 'department') as StatDim;
      const r = (str(a.range) && (a.range as string) in RANGE_LABEL ? a.range : 'month') as keyof typeof RANGE_LABEL;
      return msgText(statsMessage(c, dim, r, (arr(a.keywords) ?? []).join(' ') || null, monthRange(str(a.month))));
    }
    case 'summary': {
      const mr = monthRange(str(a.month));
      const p = (['today', 'week', 'month'].includes(String(a.period)) ? a.period : 'month') as 'today' | 'week' | 'month';
      return msgText(mr ? summaryMonthMessage(c, mr) : summaryMessage(user, c, p));
    }
    case 'my_work': {
      const r = myWorkText(user, c, d.baseUrl);
      r.nos.forEach((n) => seen.add(n));
      return r.text;
    }
    case 'show_ticket_card': {
      const no = normTicketNo(str(a.ticket_no));
      const t = no ? c.snap.tickets.find((x) => x.ticket_no === no) : undefined;
      if (!t) return 'ไม่พบงานนี้';
      if (attach.length < 3) attach.push(ticketCard(user, t, c.svc.get(t.ticket_no), c, d.baseUrl));
      return `แนบการ์ด ${t.ticket_no} ให้ผู้ใช้แล้ว`;
    }
    case 'propose_action': {
      const no = normTicketNo(str(a.ticket_no));
      if (!no || !c.snap.tickets.some((t) => t.ticket_no === no)) return 'ไม่พบงานนี้ — ยังไม่ได้ส่งการ์ด';
      const kind = a.kind === 'set_status' ? 'set_status' : 'decide';
      const note = str(a.note);
      if (kind === 'decide') {
        const dec = String(a.decision) as NonNullable<BotIntent['decision']>;
        if (!(dec in DECISION_TH)) return 'ไม่ได้ระบุว่าจะอนุมัติหรือตีกลับ — ถามผู้ใช้ก่อน';
        const blocked = await decisionBlocker(d, user, no, dec);
        if (blocked) return `ทำไม่ได้: ${blocked}`;
        const payload: Pending['payload'] = { action: 'decide', ticket_no: no, decision: dec, note };
        if (dec !== 'approve' && !note) {
          await d.store.setPending(lineUserId, { kind: 'reason', payload });
          attach.push(askReason(no, dec));
          return 'ส่งข้อความถามเหตุผลให้ผู้ใช้แล้ว (ผู้ใช้ต้องพิมพ์เหตุผลก่อนระบบจะทำรายการ)';
        }
        await d.store.setPending(lineUserId, { kind: 'confirm', payload });
        attach.push(confirmCard(no, payload, c.ws));
        return 'ส่งการ์ดยืนยันให้ผู้ใช้แล้ว — ยังไม่ได้ทำรายการจนกว่าผู้ใช้จะกดยืนยัน';
      }
      const code = str(a.status_code);
      if (!code || !c.ws.some((w) => w.code === code)) { attach.push(statusMenu(no, c.ws)); return 'ส่งเมนูให้ผู้ใช้เลือกสถานะหน้างานแล้ว'; }
      const payload: Pending['payload'] = { action: 'set_status', ticket_no: no, status_code: code, note };
      await d.store.setPending(lineUserId, { kind: 'confirm', payload });
      attach.push(confirmCard(no, payload, c.ws));
      return 'ส่งการ์ดยืนยันให้ผู้ใช้แล้ว — ยังไม่ได้ทำรายการจนกว่าผู้ใช้จะกดยืนยัน';
    }
    default:
      return `ไม่รู้จักเครื่องมือ ${name}`;
  }
}

/** โหมดเลขา: คืนข้อความตอบ (null = ใช้ไม่ได้ เช่น โมเดลไม่รองรับการเรียกเครื่องมือ → ให้ใช้ทางสำรอง) */
async function answerAsSecretary(d: BotDeps, user: StaffUser, question: string, lineUserId: string): Promise<LineMessage[] | null> {
  const ai = d.ai;
  if (!ai?.chat) return null;
  const c = await loadCtx(d);
  const history = (await d.store.history?.(lineUserId).catch(() => [])) ?? [];
  const contents: AIContent[] = [
    ...history.map((h) => ({ role: h.role, parts: [{ text: h.content }] })),
    { role: 'user', parts: [{ text: question }] },
  ];
  const attach: LineMessage[] = [];
  const seen = new Set<string>();
  let answer = '';
  const started = Date.now();
  for (let round = 0; round < AGENT_ROUNDS; round++) {
    // รอบสุดท้าย หรือใช้เวลาเกิน 30 วินาทีแล้ว → บังคับให้สรุปคำตอบจากข้อมูลที่มี (LINE/Vercel มีเวลาจำกัด)
    const last = round === AGENT_ROUNDS - 1 || Date.now() - started > 30000;
    const res = await ai.chat(agentSystem(user, c), contents, last ? [] : AGENT_TOOLS);
    contents.push(res.content);
    if (!res.calls.length) { answer = res.text; break; }
    const parts: AIPart[] = [];
    for (const call of res.calls.slice(0, 6)) {
      let out: string;
      try { out = await runTool(d, user, c, lineUserId, call.name, call.args ?? {}, attach, seen); }
      catch (e) { out = `เกิดข้อผิดพลาด: ${e instanceof Error ? e.message : String(e)}`; }
      parts.push({ functionResponse: { name: call.name, response: { result: out.slice(0, 12000) } } });
    }
    contents.push({ role: 'user', parts });
  }
  if (!answer) answer = attach.length ? 'ดูรายละเอียดด้านล่างได้เลยครับ' : 'ขออภัยครับ ตอนนี้ยังสรุปคำตอบไม่ได้ ลองถามให้เจาะจงขึ้นอีกนิด';
  await d.store.remember?.(lineUserId, question, answer).catch(() => undefined);

  // ปุ่มลัด: เลขงานที่พูดถึงในคำตอบ → กดเปิดการ์ดได้
  const mentioned = [...new Set((answer.match(/ICT-\d{4}-\d{1,5}/g) ?? []))].slice(0, 9);
  const q: QuickItem[] = mentioned.map((no) => ({ label: no, data: pb({ a: 't', no }), display: no }));
  q.push({ label: 'งานของฉัน', text: 'งานของฉัน' });
  if (history.length) q.push({ label: 'เริ่มคุยใหม่', text: 'เริ่มคุยใหม่' });
  // LINE แสดงปุ่มลัดของ "ข้อความสุดท้าย" เท่านั้น → ใส่ไว้ที่ข้อความสุดท้ายถ้ายังไม่มี
  const msgs: LineMessage[] = [text(`🤖 ${answer}`), ...attach].slice(0, 5);
  const lastMsg = msgs[msgs.length - 1];
  if (!('quickReply' in lastMsg)) lastMsg.quickReply = quick(q);
  return msgs;
}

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
      if (a === 'stats') {
        return out(await run(d, user, { action: 'stats', dimension: p.get('dm') as StatDim, range: p.get('r') as BotIntent['range'], month: p.get('m') }, lineUserId));
      }
      if (a === 'find') {
        const g = p.get('g') as FindGroup;
        return out(await run(d, user, { action: 'find', group: g in FIND_LABEL ? g : 'open', query: p.get('q'), month: p.get('m') }, lineUserId));
      }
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
        const blocked = await decisionBlocker(d, user, no, dec);
        if (blocked) return out([text(`⚠️ ${blocked}`, [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]);
        if (dec === 'approve' && p.get('cm') !== '1') {
          await d.store.clearPending(lineUserId);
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
    if (/^(เริ่มคุยใหม่|ล้างความจำ|reset)$/i.test(msg)) {
      await d.store.forget?.(lineUserId).catch(() => undefined);
      return out([text('เริ่มคุยเรื่องใหม่ได้เลยครับ (ลืมบทสนทนาก่อนหน้าแล้ว)', [{ label: 'งานของฉัน', text: 'งานของฉัน' }])]);
    }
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

    // อย่างอื่น → Gemini: มีคีย์ฝั่งเซิร์ฟเวอร์ = แปล + อ่านข้อมูลแล้วอธิบาย · ไม่มี = ส่งให้ n8n แปลคำสั่ง
    if (d.ai) {
      // โหมดเลขา (ค้นเองหลายรอบ + จำบทสนทนา) → ถ้าใช้ไม่ได้ ใช้แบบ 2 ขั้นเดิม
      try {
        const r = await answerAsSecretary(d, user, msg.slice(0, 1000), lineUserId);
        if (r) return out(r);
      } catch (e) { console.error('[bot] โหมดเลขาล้มเหลว ใช้ทางสำรอง', e); }
      return out(await answerWithAI(d, user, msg.slice(0, 1000), lineUserId));
    }
    const c = await loadCtx(d);
    return { reply_token, messages: [], line_user_id: lineUserId, needs_ai: true, ai: { system: aiPrompt(user, c.ws, c.now), text: msg.slice(0, 1000), schema: INTENT_SCHEMA } };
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

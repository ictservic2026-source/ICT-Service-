/**
 * ตัวชี้วัดของ Dashboard ทดลอง (/lab/dashboards) — pure functions ใช้ snapshot เดียวกับ Dashboard เดิม
 * ไม่มีตัวชี้วัดแบบ SLA (ปิดทันวันที่ต้องการ / เลยกำหนด) ตามที่ตกลงกัน
 */
import type { Survey, TicketLog } from '@/types';
import { groupOf, V2_GROUPS, type DashData, type DashTicket, type GroupKey } from './dashboard';
import { STATUS_META, SURVEY_ITEMS, WORK_STATUS_FALLBACK } from '@/lib/constants';
import { MONTH_SHORT, monthKey } from '@/lib/utils/format';
import { isSelfReported } from '@/lib/workflow/machine';

/* ───────── ช่วงเดือน ───────── */
export type RangeMode = 'month' | 'range' | 'year' | 'last12';
export interface RangeSel { mode: RangeMode; m1: string; m2: string; year: number }

const kOf = (iso?: string | null) => (iso ? monthKey(new Date(iso)) : '');
const addMonths = (k: string, n: number) => { const [y, m] = k.split('-').map(Number); return monthKey(new Date(y, m - 1 + n, 1)); };
export const monthLabel = (k: string, short = true) => { const [y, m] = k.split('-').map(Number); return `${MONTH_SHORT[m - 1]} ${short ? String(y + 543).slice(2) : y + 543}`; };

export function rangeKeys(r: RangeSel, now = new Date()): string[] {
  const cur = monthKey(now);
  const span = (a: string, b: string) => { const out: string[] = []; for (let k = a; k <= b; k = addMonths(k, 1)) out.push(k); return out; };
  switch (r.mode) {
    case 'month': return [r.m1];
    case 'range': return r.m1 <= r.m2 ? span(r.m1, r.m2) : span(r.m2, r.m1);
    case 'year': { const a = `${r.year}-01`; const b = `${r.year}-12` < cur ? `${r.year}-12` : cur; return span(a, b < a ? a : b); }
    case 'last12': return span(addMonths(cur, -11), cur);
  }
}
export function rangeLabel(r: RangeSel, keys: string[]): string {
  if (r.mode === 'year') return `ปี ${r.year + 543}`;
  if (r.mode === 'last12') return '12 เดือนล่าสุด';
  return keys.length === 1 ? monthLabel(keys[0], false) : `${monthLabel(keys[0])} ถึง ${monthLabel(keys[keys.length - 1])}`;
}

/* ───────── ตัวช่วย ───────── */
const DAY = 86_400_000;
const days = (a?: string | null, b?: string | null) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / DAY : null);
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const isPending = (t: DashTicket) => STATUS_META[t.status]?.pending ?? false;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface Filters { dept: string; cat: string }
export interface Comment { ticket_no: string; dept: string; staff: string | null; score: number; text: string; at: string }
export interface Waiting { code: string; name: string; category: string; n: number; oldest: number; items: { t: DashTicket; waited: number }[] }

/* ───────── โมเดลหลัก ───────── */
export function buildLab(d: DashData, surveys: Survey[], logs: TicketLog[], r: RangeSel, f: Filters, now = new Date()) {
  const keys = rangeKeys(r, now);
  const inSet = new Set(keys);
  // ทั้งปี / 12 เดือน เทียบกับเดือนเดียวกันของปีก่อน · ช่วงอื่นเทียบกับช่วงยาวเท่ากันที่อยู่ก่อนหน้า
  const prevKeys = keys.map((k) => addMonths(k, r.mode === 'year' || r.mode === 'last12' ? -12 : -keys.length));
  const prevSet = new Set(prevKeys);
  const pass = (t: DashTicket) => (!f.dept || t.department === f.dept) && (!f.cat || t.job_category === f.cat);
  const all = d.tickets.filter(pass);
  const nowIso = now.toISOString();

  const reqIn = all.filter((t) => inSet.has(kOf(t.request_date)));
  const reqPrev = all.filter((t) => prevSet.has(kOf(t.request_date)));
  const closedIn = all.filter((t) => t.status === 'DONE' && inSet.has(kOf(t.closed_at)));
  const closedPrev = all.filter((t) => t.status === 'DONE' && prevSet.has(kOf(t.closed_at)));
  const pending = all.filter(isPending);
  const leadDays = (l: DashTicket[]) => l.map((t) => days(t.request_date, t.closed_at)).filter((x): x is number => x != null && x >= 0);

  const costOf = (l: DashTicket[]) => l.reduce((a, t) => a + (Number(d.svcMap.get(t.ticket_no)?.repair_cost) || 0), 0);
  const tick = (no: string) => d.ticketMap.get(no);
  const svIn = surveys.filter((s) => inSet.has(kOf(s.created_at)) && tick(s.ticket_no) && pass(tick(s.ticket_no)!));
  const svPrev = surveys.filter((s) => prevSet.has(kOf(s.created_at)) && tick(s.ticket_no) && pass(tick(s.ticket_no)!));
  const askable = closedIn.filter((t) => d.survey.has(t.ticket_no) || !isSelfReported(t));
  const answered = askable.filter((t) => d.survey.has(t.ticket_no)).length;

  // แนวโน้มรายเดือน: ถ้าเลือกเดือนเดียว แสดง 6 เดือนจนถึงเดือนนั้น เพื่อให้มีบริบท
  const trendKeys = keys.length === 1 ? Array.from({ length: 6 }, (_, i) => addMonths(keys[0], i - 5)) : keys;
  const trend = trendKeys.map((k) => ({
    k, sel: inSet.has(k),
    in: all.filter((t) => kOf(t.request_date) === k).length,
    closed: all.filter((t) => t.status === 'DONE' && kOf(t.closed_at) === k).length,
  }));

  const stages = V2_GROUPS.filter((g) => g.key !== 'done').map((g) => ({ key: g.key, label: g.label, n: pending.filter((t) => groupOf(d, t) === g.key).length }));

  // งานที่รอปัจจัยภายนอก (สถานะหน้างานกลุ่มจัดซื้อ/รอ)
  const waitMap = new Map<string, Waiting>();
  for (const t of pending) {
    const s = d.svcMap.get(t.ticket_no);
    const ws = s?.work_status ? WORK_STATUS_FALLBACK.find((w) => w.code === s.work_status) : null;
    if (!ws || (ws.category !== 'PROCUREMENT' && ws.category !== 'WAITING')) continue;
    const waited = Math.max(0, Math.floor(days(s?.work_status_at ?? t.request_date, nowIso) ?? 0));
    const g = waitMap.get(ws.code) ?? { code: ws.code, name: ws.name_th, category: ws.category, n: 0, oldest: 0, items: [] };
    g.n++; g.oldest = Math.max(g.oldest, waited); g.items.push({ t, waited });
    waitMap.set(ws.code, g);
  }
  const waiting = [...waitMap.values()].sort((a, b) => b.n - a.n || b.oldest - a.oldest);
  for (const w of waiting) w.items.sort((a, b) => b.waited - a.waited);

  const comments: Comment[] = svIn.filter((s) => s.comment?.trim()).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((s) => ({
    ticket_no: s.ticket_no, dept: tick(s.ticket_no)?.department ?? '', staff: tick(s.ticket_no)?.staff_name ?? null, score: s.score_total, text: s.comment!.trim(), at: s.created_at,
  }));

  const countBy = (l: DashTicket[], key: (t: DashTicket) => string) =>
    Object.entries(l.reduce<Record<string, number>>((a, t) => { const k = key(t) || 'ไม่ระบุ'; a[k] = (a[k] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);
  const costByDept = Object.entries(reqIn.reduce<Record<string, number>>((a, t) => { const c = Number(d.svcMap.get(t.ticket_no)?.repair_cost) || 0; if (c > 0) a[t.department || 'ไม่ระบุ'] = (a[t.department || 'ไม่ระบุ'] ?? 0) + c; return a; }, {})).sort((a, b) => b[1] - a[1]);

  // ── สำหรับ ITL ──
  const aging = [
    { label: '0–1 วัน', min: 0, max: 1 }, { label: '2–3 วัน', min: 2, max: 3 }, { label: '4–7 วัน', min: 4, max: 7 }, { label: 'มากกว่า 7 วัน', min: 8, max: Infinity },
  ].map((b) => ({ ...b, n: pending.filter((t) => { const a = Math.floor(days(t.request_date, nowIso) ?? 0); return a >= b.min && a <= b.max; }).length }));

  const STAGE_DEF: { label: string; from: keyof DashTicket; to: keyof DashTicket }[] = [
    { label: 'รอหัวหน้างานอนุมัติ', from: 'request_date', to: 'mgr_approved_at' },
    { label: 'รอ ICO รับงาน', from: 'mgr_approved_at', to: 'ico_received_at' },
    { label: 'ICO ดำเนินการ', from: 'ico_received_at', to: 'ico_submitted_at' },
    { label: 'ITL ตรวจสอบ', from: 'ico_submitted_at', to: 'itl_approved_at' },
    { label: 'IT Manager อนุมัติ', from: 'itl_approved_at', to: 'itm_approved_at' },
    { label: 'ปิดงาน', from: 'itm_approved_at', to: 'closed_at' },
  ];
  const stageTime = STAGE_DEF.map((s) => {
    const xs = closedIn.map((t) => days(t[s.from] as string | null, t[s.to] as string | null)).filter((x): x is number => x != null && x >= 0);
    return { label: s.label, med: median(xs), n: xs.length };
  });

  const staffNames = [...new Set(all.map((t) => t.staff_name).filter((x): x is string => !!x))].sort();
  const staff = staffNames.map((name) => {
    const mine = all.filter((t) => t.staff_name === name);
    const cl = closedIn.filter((t) => t.staff_name === name);
    const sv = svIn.filter((s) => tick(s.ticket_no)?.staff_name === name).map((s) => s.score_total);
    return { name, open: mine.filter(isPending).length, closed: cl.length, med: median(leadDays(cl)), sat: avg(sv) };
  }).sort((a, b) => b.open - a.open || b.closed - a.closed);

  const bounceLogs = logs.filter((l) => (l.status === 'BACK_TO_ICO' || l.status === 'BACK_TO_ITL') && inSet.has(kOf(l.created_at)) && tick(l.ticket_no) && pass(tick(l.ticket_no)!));
  const bouncedTickets = new Set(bounceLogs.map((l) => l.ticket_no));
  const submitted = all.filter((t) => inSet.has(kOf(t.ico_submitted_at))).length;

  const q = SURVEY_ITEMS.map((it) => {
    const vals = svIn.map((s) => s[`score_q${it.n}` as keyof Survey] as number);
    return { ...it, avg: avg(vals) };
  });

  return {
    keys, prevKeys,
    reqIn: reqIn.length, reqPrev: reqPrev.length,
    closedIn: closedIn.length, closedPrev: closedPrev.length,
    openNow: pending.length, urgentNow: pending.filter((t) => t.priority === 'URGENT').length,
    lead: median(leadDays(closedIn)), leadPrev: median(leadDays(closedPrev)),
    cost: costOf(reqIn), costPrev: costOf(reqPrev), costN: reqIn.filter((t) => Number(d.svcMap.get(t.ticket_no)?.repair_cost) > 0).length,
    sat: avg(svIn.map((s) => s.score_total)), satPrev: avg(svPrev.map((s) => s.score_total)), satN: svIn.length,
    responseRate: askable.length ? answered / askable.length : null, askable: askable.length,
    trend, stages, waiting, comments, q,
    depts: countBy(reqIn, (t) => t.department).slice(0, 8),
    cats: countBy(reqIn, (t) => t.job_category ?? ''),
    costByDept: costByDept.slice(0, 6),
    approve: all.filter((t) => t.status === 'ITM_WAIT').sort((a, b) => a.request_date.localeCompare(b.request_date)),
    itlQueue: all.filter((t) => t.status === 'ITL_WAIT').sort((a, b) => a.request_date.localeCompare(b.request_date)),
    aging, stageTime, staff,
    bounce: { tickets: bouncedTickets.size, events: bounceLogs.length, submitted },
    pending, closedList: closedIn, svIn,
  };
}
export type LabModel = ReturnType<typeof buildLab>;

/** มุมมอง ICO: กรองโมเดลเฉพาะงานของเจ้าหน้าที่คนหนึ่ง */
export function personView(d: DashData, m: LabModel, name: string, now = new Date()) {
  const mine = (t: DashTicket) => t.staff_name === name || t.ico_name === name;
  const open = m.pending.filter(mine).map((t) => ({ t, age: Math.floor(days(t.request_date, now.toISOString()) ?? 0), group: groupOf(d, t) as GroupKey | null }))
    .sort((a, b) => Number(b.t.priority === 'URGENT') - Number(a.t.priority === 'URGENT') || Number(b.group === 'bounce') - Number(a.group === 'bounce') || b.age - a.age);
  const closed = m.closedList.filter(mine);
  const sv = m.svIn.filter((s) => { const t = d.ticketMap.get(s.ticket_no); return t && mine(t); });
  return {
    open,
    todo: open.filter((x) => x.t.status === 'ICO_WORK' || x.t.status === 'ICO_FINAL'),
    bounced: open.filter((x) => x.group === 'bounce'),
    urgent: open.filter((x) => x.t.priority === 'URGENT'),
    waitingOthers: open.filter((x) => ['ITL_WAIT', 'ITM_WAIT', 'OPEN', 'MGR_WAIT'].includes(x.t.status)),
    closed: closed.length,
    lead: median(closed.map((t) => days(t.request_date, t.closed_at)).filter((x): x is number => x != null && x >= 0)),
    sat: avg(sv.map((s) => s.score_total)), satN: sv.length,
    comments: m.comments.filter((c) => c.staff === name),
    waiting: m.waiting.map((w) => ({ ...w, items: w.items.filter((i) => mine(i.t)) })).filter((w) => w.items.length),
  };
}

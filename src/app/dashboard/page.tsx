'use client';

import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle, CheckCircle2, Clock, Copy, Inbox, Printer, Search, Smile, Wallet, X,
} from 'lucide-react';
import {
  RANGE_MODE_LABEL, STATUS_FILTER_LABEL, catBars, costSummary, defaultFilter, estimateSummary, deptBars,
  departmentsOf, groupCounts, headlineCounts, makeCtx, monthRows, queueRows, satisfaction, staffOf,
  svTrack, V2_GROUPS, type Ctx, type DashFilter, type DashTicket, type MonthRow, type RangeMode, type StatusFilter,
} from '@/lib/analytics/dashboard';
import { CAT_KNOWN } from '@/lib/analytics/dashboard';
import { SURVEY_KPI_THRESHOLD } from '@/lib/constants';
import { MONTH_SHORT, fmtBaht, fmtDate, fmtEstimate, fmtShortDate } from '@/lib/utils/format';
import { useDashData, useTheme, useToast } from '@/hooks';
import { StaffShell } from '@/components/layout/StaffShell';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/Field';
import { StatusBadge, Badge, UrgentBadge } from '@/components/ui/Badge';
import { PageLoading } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { Donut, HBars, MonthlyChart } from '@/components/dashboard/Charts';
import { CostByMonth, DeptMonthHeat, ValueBars } from '@/components/dashboard/Insights';
import { SortHead, useTableSort, type SortCol } from '@/components/dashboard/SortTable';
import { TicketDrawer } from '@/components/dashboard/TicketDrawer';
import { SurveyDetailModal } from '@/components/tickets/SurveyDetail';

const MODES = Object.keys(RANGE_MODE_LABEL) as RangeMode[];
const OPEN_ST = ['OPEN', 'MGR_WAIT', 'ICO_WORK', 'ITL_WAIT', 'ITM_WAIT', 'ICO_FINAL'];

/** แท็บของ Dashboard — ภาพรวมอยู่หน้าแรก ที่เหลือเจาะลึกทีละเรื่อง */
type TabKey = 'over' | 'queue' | 'dept' | 'cost' | 'sat';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'over', label: 'ภาพรวม' }, { key: 'queue', label: 'รายการงาน' }, { key: 'dept', label: 'แผนก' },
  { key: 'cost', label: 'ค่าใช้จ่าย' }, { key: 'sat', label: 'ความพึงพอใจ' },
];

/** 24 เดือนล่าสุด (ใหม่ → เก่า) เป็นภาษาไทย พ.ศ. — ใช้แทน input type=month ที่แสดงตามภาษาเบราว์เซอร์ */
function monthOptions(now = new Date()) {
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: `${MONTH_SHORT[d.getMonth()]} ${d.getFullYear() + 543}` };
  });
}

export default function DashboardPage() {
  const { data, loading, error } = useDashData();
  const { dark } = useTheme();
  const toast = useToast();
  const [f, setF] = useState<DashFilter>(() => defaultFilter());
  const [tab, setTab] = useState<TabKey>('over');
  const [drawer, setDrawer] = useState<string | null>(null);
  const [svNo, setSvNo] = useState<string | null>(null);

  const set = (p: Partial<DashFilter>) => setF((x) => ({ ...x, ...p }));
  /** เลือกสถานะแล้วไปที่แท็บรายการงาน (กดซ้ำ = ยกเลิก) */
  const pickStatus = (st: StatusFilter) => { setF((x) => ({ ...x, status: x.status === st ? '' : st })); setTab('queue'); };
  const pickMonth = (key: string) => setF((x) => (x.mode === 'month' && x.month === key ? { ...x, mode: 'all' } : { ...x, mode: 'month', month: key }));

  const c = useMemo(() => (data ? makeCtx(data, f) : null), [data, f]);
  const mOpts = useMemo(() => monthOptions(), []);

  /** ภาพรวมทั้งระบบ (ไม่ขึ้นกับช่วงเวลา): งานที่ยังเปิด / งานด่วนที่ยังเปิด / คะแนนเดือนล่าสุด */
  const sys = useMemo(() => {
    if (!data) return null;
    const open = data.tickets.filter((t) => OPEN_ST.includes(t.status) && (!f.dept || t.department === f.dept));
    const sv = [...data.survey.values()];
    const bkm = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 7);
    const lastKey = sv.map((x) => bkm(x.created_at)).sort().pop();
    const last = lastKey ? sv.filter((x) => bkm(x.created_at) === lastKey) : [];
    return {
      open: open.length,
      urgent: open.filter((t) => t.priority === 'URGENT').length,
      lastSat: last.length ? { avg: last.reduce((a, x) => a + x.score_total, 0) / last.length, n: last.length, label: `${MONTH_SHORT[+lastKey!.slice(5, 7) - 1]} ${+lastKey!.slice(0, 4) + 543}` } : null,
    };
  }, [data, f.dept]);

  const v = useMemo(() => {
    if (!c) return null;
    return {
      g: groupCounts(c), head: headlineCounts(c), rows: queueRows(c, f.status),
      cost: costSummary(c), est: estimateSummary(c), sat: satisfaction(c),
      cat: catBars(c), dept: deptBars(c), months: monthRows(c), tr: svTrack(c),
      ...extras(c),
    };
  }, [c, f.status]);

  const surveyLink = (no: string) => {
    const t = data?.ticketMap.get(no);
    return t?.survey_token ? `${window.location.origin}/survey/${t.survey_token}` : '';
  };

  /** ป้ายตัวกรองที่เปิดอยู่ — กดกากบาทเพื่อล้างทีละอัน */
  const chips: { k: string; label: string; clear: () => void }[] = [];
  if (f.q.trim()) chips.push({ k: 'q', label: `ค้นหา: ${f.q.trim()}`, clear: () => set({ q: '' }) });
  if (f.dept) chips.push({ k: 'dept', label: `แผนก ${f.dept}`, clear: () => set({ dept: '' }) });
  if (f.cat) chips.push({ k: 'cat', label: `ประเภท ${f.cat}`, clear: () => set({ cat: '' }) });
  if (f.staff) chips.push({ k: 'staff', label: `ผู้รับผิดชอบ ${f.staff}`, clear: () => set({ staff: '' }) });
  if (f.who) chips.push({ k: 'who', label: f.who === 'ICO' ? 'งาน ICO' : 'งาน Direct ITL', clear: () => set({ who: '' }) });
  if (f.priority) chips.push({ k: 'pri', label: f.priority === 'URGENT' ? 'เฉพาะงานด่วน' : 'เฉพาะงานปกติ', clear: () => set({ priority: '' }) });
  if (f.status) chips.push({ k: 'st', label: statusLabel(f.status), clear: () => set({ status: '' }) });

  return (
    <StaffShell roles={['ICO', 'ITL', 'ITM', 'ADMIN']} title="Dashboard" wide subtitle={c ? `ช่วงเวลา: ${c.range.label}` : undefined}
      actions={<Button variant="ghost" size="sm" onClick={() => window.print()} aria-label="พิมพ์"><Printer className="size-4" /></Button>}>
      {error && <p role="alert" className="mb-3 rounded-xl border border-err/40 bg-[var(--err-bg)] p-3 text-sm text-err">โหลดข้อมูลไม่สำเร็จ: {error}</p>}
      {loading || !data || !c || !v ? <PageLoading /> : (
        <div className="space-y-4" data-testid="dashboard">
          {/* ───── ตัวกรอง ───── */}
          <Card className="no-print p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
              <Field label="ค้นหา (เลขที่งาน / เรื่อง / ผู้แจ้ง)" htmlFor="df-q" className="sm:col-span-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" aria-hidden />
                  <Input id="df-q" data-testid="df-q" type="search" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="เช่น UPS, 2610, QAQC" className="pl-9" />
                </div>
              </Field>
              <Field label="ช่วงเวลา" htmlFor="df-mode"><Select id="df-mode" data-testid="df-mode" value={f.mode} onChange={(e) => set({ mode: e.target.value as RangeMode })}>{MODES.map((m) => <option key={m} value={m}>{RANGE_MODE_LABEL[m]}</option>)}</Select></Field>
              {(f.mode === 'month' || f.mode === 'months') && <Field label={f.mode === 'months' ? 'ตั้งแต่เดือน' : 'เดือน'} htmlFor="df-month"><Select id="df-month" data-testid="df-month" value={f.month} onChange={(e) => set({ month: e.target.value })}>{mOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>}
              {f.mode === 'months' && <Field label="ถึงเดือน" htmlFor="df-month2"><Select id="df-month2" value={f.month2} onChange={(e) => set({ month2: e.target.value })}>{mOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>}
              {f.mode === 'range' && <><Field label="ตั้งแต่วันที่" htmlFor="df-from"><Input id="df-from" data-testid="df-from" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field><Field label="ถึงวันที่" htmlFor="df-to"><Input id="df-to" data-testid="df-to" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></Field></>}
              <Field label="แผนก" htmlFor="df-dept"><Select id="df-dept" data-testid="df-dept" value={f.dept} onChange={(e) => set({ dept: e.target.value })}><option value="">ทุกแผนก</option>{departmentsOf(data).map((d) => <option key={d} value={d}>{d}</option>)}</Select></Field>
              <Field label="ประเภทงาน" htmlFor="df-cat"><Select id="df-cat" data-testid="df-cat" value={f.cat} onChange={(e) => set({ cat: e.target.value })}><option value="">ทุกประเภท</option>{CAT_KNOWN.map((k) => <option key={k.key} value={k.value}>{k.label}</option>)}</Select></Field>
              <Field label="ผู้รับผิดชอบ" htmlFor="df-staff"><Select id="df-staff" data-testid="df-staff" value={f.staff} onChange={(e) => set({ staff: e.target.value })}><option value="">ทุกคน</option>{staffOf(data).map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
              <Field label="ความเร่งด่วน" htmlFor="df-pri"><Select id="df-pri" data-testid="df-pri" value={f.priority} onChange={(e) => set({ priority: e.target.value as DashFilter['priority'] })}><option value="">ทุกระดับ</option><option value="URGENT">ด่วน</option><option value="NORMAL">ปกติ</option></Select></Field>
              <Field label="สถานะงาน" htmlFor="df-status"><Select id="df-status" data-testid="df-status" value={f.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
                <option value="">{STATUS_FILTER_LABEL['']}</option><option value="pending">{STATUS_FILTER_LABEL.pending}</option>{V2_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}<option value="void">{STATUS_FILTER_LABEL.void}</option>
              </Select></Field>
              <div className="flex items-end"><Button variant="secondary" onClick={() => setF(defaultFilter())} data-testid="df-reset">รีเซ็ต</Button></div>
            </div>
            {chips.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3" data-testid="df-chips">
                <span className="text-xs text-sub">ตัวกรองที่เปิดอยู่:</span>
                {chips.map((ch) => (
                  <button key={ch.k} type="button" onClick={ch.clear} aria-label={`ล้างตัวกรอง ${ch.label}`}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-brand bg-brand-pale px-3 text-xs font-medium text-brand-d hover:brightness-95">
                    {ch.label}<X className="size-3" aria-hidden />
                  </button>
                ))}
              </div>
            )}
          </Card>

          {/* ───── KPI หลัก (กดเพื่อเจาะดูต่อ) ───── */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6" data-testid="kpi-main">
            {([
              { k: 'total', icon: Inbox, label: 'คำขอในช่วงนี้', val: String(v.head.total), note: 'ใบงาน · ดูทั้งหมด', warn: false, on: false, go: () => { set({ status: '' }); setTab('queue'); } },
              { k: 'pending', icon: Clock, label: 'อยู่ระหว่างดำเนินการ', val: String(v.head.pending), note: `ทั้งระบบเปิดอยู่ ${sys?.open ?? 0} งาน`, warn: false, on: f.status === 'pending', go: () => pickStatus('pending') },
              { k: 'done', icon: CheckCircle2, label: 'ปิดงานแล้ว', val: String(v.head.done), note: v.head.total ? `${Math.round((v.head.done / v.head.total) * 100)}% ของคำขอในช่วงนี้` : '—', warn: false, on: f.status === 'done', go: () => pickStatus('done') },
              { k: 'urgent', icon: AlertTriangle, label: 'งานด่วนที่ยังเปิด', val: String(sys?.urgent ?? 0), note: sys?.urgent ? 'ใบงาน · กดเพื่อดู' : 'ไม่มีงานด่วนค้าง', warn: (sys?.urgent ?? 0) > 0, on: f.priority === 'URGENT',
                go: () => { setF((p) => (p.priority === 'URGENT' ? { ...p, priority: '' } : { ...p, priority: 'URGENT', status: 'pending', mode: 'all' })); setTab('queue'); } },
              { k: 'cost', icon: Wallet, label: 'ค่าใช้จ่ายรวม', val: kpiBaht(v.cost.total), title: `${fmtBaht(v.cost.total)} บาท`, note: `บาท · ${v.cost.count} เคส`, warn: false, on: false, go: () => setTab('cost') },
              { k: 'sat', icon: Smile, label: 'ความพึงพอใจ', val: v.sat.avg != null ? v.sat.avg.toFixed(1) : '—', note: `เต็ม 100 · ${v.sat.n} ใบ`, warn: false, on: false, go: () => setTab('sat') },
            ]).map((x) => (
              <button key={x.k} type="button" data-testid={`kpi2-${x.k}`} aria-pressed={x.on} onClick={x.go} title={'title' in x ? x.title : undefined}
                className={clsx('flex items-start gap-3 rounded-2xl border p-4 text-left transition hover:border-brand',
                  x.warn ? 'bg-[var(--err-bg)]' : 'bg-surface', x.on ? 'border-brand ring-2 ring-brand/20' : 'border-line')}>
                <span className={clsx('hidden size-10 shrink-0 items-center justify-center rounded-xl sm:flex', x.warn ? 'bg-err/15 text-err' : 'bg-brand-pale text-brand-d')}><x.icon className="size-5" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className={clsx('block text-[13px] font-medium', x.warn ? 'text-[var(--err-fg)]' : 'text-sub')}>{x.label}</span>
                  <span className={clsx('num mt-1 block truncate leading-none font-semibold tracking-tight tabular-nums', kpiSize(x.val), x.warn ? 'text-err' : 'text-ink')} data-testid={`kpi2-val-${x.k}`}>{x.val}</span>
                  <span className="mt-1.5 block truncate text-xs text-sub">{x.note}</span>
                </span>
              </button>
            ))}
          </div>

          {/* ───── แท็บ ───── */}
          <div className="no-print flex flex-wrap gap-1 rounded-2xl border border-line bg-surface-2 p-1" role="tablist" aria-label="มุมมอง Dashboard" data-testid="dash-tabs">
            {TABS.map((t) => {
              const on = tab === t.key;
              const n = t.key === 'queue' ? v.rows.length : t.key === 'dept' ? v.deptRows.length : t.key === 'cost' ? v.cost.count : t.key === 'sat' ? v.sat.n : null;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} data-testid={`tab-${t.key}`} onClick={() => setTab(t.key)}
                  className={clsx('h-11 min-w-[104px] flex-1 rounded-xl px-4 text-sm transition', on ? 'bg-brand font-semibold text-on-brand shadow-card' : 'font-medium text-sub hover:bg-surface')}>
                  {t.label}{n != null && <span className={clsx('num ml-1.5 font-normal', on ? 'opacity-80' : 'text-mute')}>{n}</span>}
                </button>
              );
            })}
          </div>

          {/* ═════ ภาพรวม ═════ */}
          {tab === 'over' && (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <CardHeader title="12 เดือนล่าสุด" subtitle="แท่งทึบ = ปิดงานแล้ว · คลิกแท่งเพื่อกรองเป็นเดือนนั้น (คลิกซ้ำ = ทุกช่วงเวลา)" />
                  <div className="px-5 py-3"><MonthlyChart rows={v.months} onPick={pickMonth} /></div>
                </Card>
                <Card>
                  <CardHeader title="สัดส่วนตามขั้นตอน" subtitle="คลิกส่วนของวงกลมเพื่อดูรายการ" />
                  <div className="flex flex-col items-center gap-4 p-5">
                    <Donut parts={V2_GROUPS.map((g) => ({ key: g.key, label: g.label, value: v.g[g.key], color: dark ? g.dark : g.color }))} onPick={(k) => pickStatus(k as StatusFilter)} active={V2_GROUPS.some((g) => g.key === f.status) ? f.status : undefined} />
                    <ul className="grid w-full grid-cols-2 gap-x-3 gap-y-1 text-xs">{V2_GROUPS.map((g) => <li key={g.key}><button type="button" onClick={() => pickStatus(g.key)} className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-surface-2"><span className="size-2.5 rounded-full" style={{ background: dark ? g.dark : g.color }} />{g.label}<b className="num ml-auto">{v.g[g.key]}</b></button></li>)}</ul>
                  </div>
                </Card>
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <CardHeader title="งานที่ต้องติดตาม" subtitle="งานค้าง เรียงจากแจ้งนานสุด · คลิกเพื่อดูรายละเอียด"
                    action={<Button size="sm" variant="secondary" onClick={() => pickStatus('pending')}>ดูงานค้างทั้งหมด</Button>} />
                  <ul className="divide-y divide-line">
                    {v.oldest.map((t) => (
                      <li key={t.ticket_no}>
                        <button type="button" onClick={() => setDrawer(t.ticket_no)} className="flex w-full items-start gap-3 px-5 py-2.5 text-left hover:bg-brand-pale/60">
                          <span className="min-w-0 flex-1">
                            <span className="num text-xs font-bold text-brand-d">{t.ticket_no}</span>
                            <span className="block truncate text-sm">{t.issue_detail}</span>
                            <span className="block truncate text-xs text-mute">{t.requester_name} · {t.department} · แจ้ง {fmtShortDate(t.request_date)}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            <StatusBadge status={t.status} short />
                            <span className="num mt-1 block text-xs text-sub">ค้าง {t.age} วัน</span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {!v.oldest.length && <li><EmptyState title="ไม่มีงานค้างในช่วงนี้" /></li>}
                  </ul>
                </Card>
                <div className="space-y-4">
                  <Card>
                    <CardHeader title="ค่าใช้จ่าย" subtitle="ยอดจริงที่บันทึกแล้ว" action={<Button size="sm" variant="secondary" onClick={() => setTab('cost')}>ดูทั้งหมด</Button>} />
                    <div className="p-5">
                      <p className="num text-3xl font-bold">{fmtBaht(v.cost.total)}<span className="ml-1 text-sm font-normal text-mute">บาท</span></p>
                      <dl className="mt-3 space-y-1 text-xs">
                        <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">เคสที่มีค่าใช้จ่าย</dt><dd className="num font-semibold">{v.cost.count} เคส</dd></div>
                        <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">สูงสุด</dt><dd className="num font-semibold">{v.topCost[0] ? `${v.topCost[0].ticket_no} · ${fmtBaht(v.topCost[0].cost)}` : '—'}</dd></div>
                        {v.est.count > 0 && <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">รอยอดจริง (ประมาณการ)</dt><dd className="num font-semibold">{v.est.count} เคส · {fmtEstimate(v.est.min, v.est.max)}</dd></div>}
                      </dl>
                    </div>
                  </Card>
                  <Card>
                    <CardHeader title="ความพึงพอใจ" subtitle={`KPI ≥ ${SURVEY_KPI_THRESHOLD} คะแนน`} action={<Button size="sm" variant="secondary" onClick={() => setTab('sat')}>ดูทั้งหมด</Button>} />
                    <div className="p-5">
                      <p className="num text-3xl font-bold">{v.sat.avg != null ? v.sat.avg.toFixed(1) : '—'}<span className="ml-1 text-sm font-normal text-mute">/ 100</span></p>
                      <dl className="mt-3 space-y-1 text-xs">
                        <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">แบบประเมินที่ได้รับ</dt><dd className="num font-semibold">{v.sat.n} ใบ</dd></div>
                        <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">ได้คะแนนเต็ม 100</dt><dd className="num font-semibold">{v.full100} ใบ</dd></div>
                        <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">รอผู้แจ้งประเมิน</dt><dd className="num font-semibold">{v.tr.pend.length} งาน</dd></div>
                      </dl>
                    </div>
                  </Card>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card><CardHeader title="ตามแผนก" subtitle="คลิกเพื่อกรองทั้งหน้า" /><div className="max-h-[320px] overflow-y-auto p-5"><HBars rows={v.dept.rows.map((r) => ({ label: r.k, n: r.n }))} max={v.dept.max} color="var(--navy-2)" onPick={(x) => set({ dept: x })} active={f.dept} /></div></Card>
                <Card><CardHeader title="ตามประเภทงาน" subtitle="คลิกเพื่อกรองทั้งหน้า" /><div className="p-5"><HBars rows={v.cat.rows} max={v.cat.max} onPick={(x) => set({ cat: x })} active={f.cat} /></div></Card>
              </div>
            </div>
          )}

          {/* ═════ รายการงาน ═════ */}
          {tab === 'queue' && (
            <div className="space-y-4">
              <div className="no-print flex flex-wrap gap-1.5" role="group" aria-label="กรองตามขั้นตอน">
                {([['', 'ทั้งหมด', v.head.total], ['pending', 'ค้างทุกขั้น', v.head.pending]] as [StatusFilter, string, number][])
                  .concat(V2_GROUPS.map((g) => [g.key, g.label, v.g[g.key]] as [StatusFilter, string, number]))
                  .map(([k, label, n]) => {
                    const on = f.status === k;
                    return (
                      <button key={k || 'all'} type="button" aria-pressed={on} onClick={() => set({ status: k })}
                        className={clsx('h-10 rounded-full border px-4 text-[13px] font-medium transition', on ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-sub hover:border-brand')}>
                        {label} <span className="num">· {n}</span>
                      </button>
                    );
                  })}
              </div>
              <Card id="queue">
                <CardHeader title="รายการงาน" subtitle={`${v.rows.length} รายการ · ${statusLabel(f.status)} · คลิกแถวเพื่อดูรายละเอียด`} />
                <QueueTable rows={v.rows} costOf={v.costOf} onOpen={setDrawer} />
              </Card>
            </div>
          )}

          {/* ═════ แผนก ═════ */}
          {tab === 'dept' && (
            <div className="space-y-4">
              <Card>
                <CardHeader title="แผนก × เดือน" subtitle="สีเข้ม = แจ้งมาก · คลิกชื่อแผนกหรือชื่อเดือนเพื่อกรอง" />
                <div className="p-5"><DeptMonthHeat months={v.months} rows={v.heat} activeDept={f.dept} onPickDept={(d) => set({ dept: d })} onPickMonth={pickMonth} /></div>
              </Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader title="สรุปตามแผนก" subtitle="คลิกหัวคอลัมน์เพื่อเรียง · คลิกชื่อแผนกเพื่อกรองทั้งหน้า" />
                  <DeptTable rows={v.deptRows} active={f.dept} onPick={(d) => set({ dept: d })} />
                </Card>
                <Card>
                  <CardHeader title="ตามผู้รับผิดชอบ" subtitle="จำนวนงานที่รับผิดชอบ · คลิกเพื่อกรองทั้งหน้า" />
                  <div className="max-h-[420px] overflow-y-auto p-5">
                    <ValueBars rows={v.staffRows} unit="งาน" color="var(--navy-2)" active={f.staff} onPick={(s) => set({ staff: s })} />
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* ═════ ค่าใช้จ่าย ═════ */}
          {tab === 'cost' && (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-3">
                <Card data-testid="cost-card">
                  <CardHeader title="ค่าใช้จ่ายรวม" subtitle={`${v.cost.count} เคสที่มีค่าใช้จ่าย · ${c.range.label}`} />
                  <div className="p-5">
                    <p className="num text-3xl font-bold" data-testid="cost-total">{fmtBaht(v.cost.total)}<span className="ml-1 text-sm font-normal text-mute">บาท</span></p>
                    <p className="mt-0.5 text-xs text-mute">ยอดจริงที่บันทึกแล้ว</p>
                    {v.est.count > 0 && (
                      <p className="mt-3 rounded-lg bg-[var(--warn-bg)] px-3 py-2 text-xs text-sub" data-testid="cost-estimate" title={v.est.nos.join(', ')}>
                        รอยอดจริงอีก <b className="num">{v.est.count}</b> เคส · ประมาณการรวม <b className="num">{fmtEstimate(v.est.min, v.est.max)}</b> (ยังไม่นับในยอดรวม)
                      </p>
                    )}
                    <dl className="mt-3 space-y-1 text-xs">
                      <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">งาน ICO</dt><dd className="num font-semibold">{fmtBaht(v.cost.ico)} ({Math.round(v.cost.icoPct)}%)</dd></div>
                      <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">งาน Direct ITL</dt><dd className="num font-semibold">{fmtBaht(v.cost.itl)} ({Math.round(v.cost.itlPct)}%)</dd></div>
                      <div className="flex justify-between gap-3 border-t border-line/70 pt-1"><dt className="text-sub">เฉลี่ยต่อเคสที่มีค่าใช้จ่าย</dt><dd className="num font-semibold">{v.cost.count ? fmtBaht(Math.round(v.cost.total / v.cost.count)) : '—'}</dd></div>
                    </dl>
                  </div>
                </Card>
                <Card className="lg:col-span-2">
                  <CardHeader title="ค่าใช้จ่ายรายเดือน" subtitle="คลิกแท่งเพื่อกรองเป็นเดือนนั้น" />
                  <div className="px-5 py-3"><CostByMonth rows={v.costMonths} onPick={pickMonth} /></div>
                </Card>
              </div>
              <div className="grid gap-4 lg:grid-cols-3">
                <Card>
                  <CardHeader title="ค่าใช้จ่ายตามแผนก" subtitle="คลิกเพื่อกรองทั้งหน้า" />
                  <div className="max-h-[360px] overflow-y-auto p-5"><ValueBars rows={v.costDept} unit="บาท" active={f.dept} onPick={(d) => set({ dept: d })} /></div>
                </Card>
                <Card className="lg:col-span-2">
                  <CardHeader title="งานที่มีค่าใช้จ่าย" subtitle="คลิกหัวคอลัมน์เพื่อเรียง · คลิกแถวเพื่อดูรายละเอียด" />
                  <CostTable rows={v.topCost} onOpen={setDrawer} />
                </Card>
              </div>
            </div>
          )}

          {/* ═════ ความพึงพอใจ ═════ */}
          {tab === 'sat' && (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-3">
                <Card data-testid="sat-card">
                  <CardHeader title="ความพึงพอใจ" subtitle={`KPI ≥ ${SURVEY_KPI_THRESHOLD} คะแนน · ${v.sat.n} แบบประเมิน`} />
                  <div className="p-5">
                    {v.sat.n > 0 && <div className="flex items-baseline gap-3"><span className="num text-4xl font-bold" data-testid="sat-avg" style={{ color: v.sat.tone === 'ok' ? 'var(--ok)' : v.sat.tone === 'warn' ? 'var(--warn)' : v.sat.tone === 'bad' ? 'var(--err)' : 'var(--mute)' }}>{v.sat.avg != null ? v.sat.avg.toFixed(1) : '—'}</span><span className="text-xs text-sub">/ 100</span>{v.sat.avg != null && <Badge tone={v.sat.tone === 'ok' ? 'green' : v.sat.tone === 'warn' ? 'amber' : 'red'}>{v.sat.tone === 'ok' ? 'ถึง KPI' : 'ต่ำกว่า KPI'}</Badge>}</div>}
                    {v.sat.n === 0 ? (
                      <div className="mt-3 rounded-xl border border-dashed border-line p-4 text-sm text-sub" data-testid="sat-empty">
                        ยังไม่มีแบบประเมินในช่วงนี้ — แบบประเมินจะมาหลังปิดงาน
                        {sys?.lastSat && <p className="mt-1.5 text-xs">คะแนนล่าสุดที่มี: <b className="num text-ink">{sys.lastSat.avg.toFixed(1)}</b> ({sys.lastSat.label} · {sys.lastSat.n} แบบประเมิน)</p>}
                      </div>
                    ) : <div className="mt-4 space-y-2.5">{v.sat.q.map((q) => <div key={q.label} className="text-xs"><div className="mb-1 flex justify-between"><span>{q.label}</span><b className="num">{q.avg.toFixed(1)}</b></div><div className="h-2 rounded-full bg-surface-3"><div className="h-full rounded-full" style={{ width: `${q.pct}%`, background: q.pct >= 96 ? 'var(--ok)' : q.pct >= 75 ? 'var(--warn)' : 'var(--err)' }} /></div></div>)}</div>}
                  </div>
                </Card>
                <Card>
                  <CardHeader title="การกระจายคะแนน" subtitle="จำนวนแบบประเมินในแต่ละช่วง" />
                  <div className="p-5"><ValueBars rows={v.scoreDist} unit="ใบ" /></div>
                </Card>
                <Card>
                  <CardHeader title="คะแนนรายเดือน" subtitle="เฉลี่ยของงานที่แจ้งในเดือนนั้น" />
                  <div className="p-5"><ValueBars rows={v.satMonths} color="var(--ok)" /></div>
                </Card>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader title={`งานที่คะแนนไม่ถึง KPI (ต่ำกว่า ${SURVEY_KPI_THRESHOLD})`} subtitle="ใช้ทบทวนว่าควรปรับตรงไหน · คลิกเพื่อดูผลประเมิน" />
                  <ul className="divide-y divide-line">
                    {v.lowScores.map((r) => (
                      <li key={r.ticket_no}>
                        <button type="button" onClick={() => setSvNo(r.ticket_no)} className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-brand-pale/60">
                          <span className="min-w-0 flex-1"><span className="num text-xs font-bold text-brand-d">{r.ticket_no}</span><span className="block truncate text-sm">{r.issue_detail}</span><span className="block truncate text-xs text-mute">{r.requester_name} · {r.department}</span></span>
                          <Badge tone={r.score >= SURVEY_KPI_THRESHOLD ? 'green' : 'amber'}>{r.score}</Badge>
                        </button>
                      </li>
                    ))}
                    {!v.lowScores.length && <li><EmptyState title={`ทุกงานได้คะแนนถึง KPI (${SURVEY_KPI_THRESHOLD} ขึ้นไป)`} /></li>}
                  </ul>
                </Card>
                <Card data-testid="survey-tracking">
                  <CardHeader title="ติดตามแบบประเมิน" subtitle={`รอประเมิน ${v.tr.pend.length} · ประเมินแล้ว ${v.tr.evaluated.length}`} />
                  <div className="grid gap-4 p-5">
                    <div><h4 className="mb-2 text-xs font-semibold text-warn">⏳ รอประเมิน</h4>
                      <ul className="max-h-56 space-y-1.5 overflow-y-auto">{v.tr.pend.map((t) => (
                        <li key={t.ticket_no} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs"><button className="num font-bold text-brand-d" onClick={() => setDrawer(t.ticket_no)}>{t.ticket_no}</button><span className="min-w-0 flex-1 truncate text-sub">{t.requester_name} · ปิด {fmtShortDate(t.closed_at)}</span>
                          <Button size="sm" variant="secondary" aria-label={`คัดลอกลิงก์ประเมิน ${t.ticket_no}`} onClick={() => { const u = surveyLink(t.ticket_no); navigator.clipboard?.writeText(u).then(() => toast.success('คัดลอกลิงก์แล้ว')).catch(() => toast.info(u)); }}><Copy className="size-3.5" />ลิงก์</Button></li>))}
                        {!v.tr.pend.length && <li className="py-4 text-center text-xs text-mute">ไม่มีรายการค้างประเมิน 🎉</li>}</ul></div>
                    <div><h4 className="mb-2 text-xs font-semibold text-ok">✅ ประเมินแล้ว</h4>
                      <ul className="max-h-56 space-y-1.5 overflow-y-auto">{v.tr.evaluated.map((t) => { const s = data.survey.get(t.ticket_no)!; return (
                        <li key={t.ticket_no}><button onClick={() => setSvNo(t.ticket_no)} className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-xs hover:border-brand"><b className="num text-brand-d">{t.ticket_no}</b><span className="min-w-0 flex-1 truncate text-sub">{t.requester_name}</span><Badge tone={s.score_total >= SURVEY_KPI_THRESHOLD ? 'green' : 'amber'}>{s.score_total}</Badge></button></li>); })}
                        {!v.tr.evaluated.length && <li className="py-4 text-center text-xs text-mute">ยังไม่มีแบบประเมิน</li>}</ul></div>
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* ───── สรุปรายเดือน (แสดงทุกแท็บ) ───── */}
          <Card>
            <CardHeader title="สรุปรายเดือน" subtitle="แสดงเฉพาะเดือนที่มีงาน · เดือนที่อยู่ในตัวกรองจะไฮไลต์ · คลิกหัวคอลัมน์เพื่อเรียง คลิกชื่อเดือนเพื่อกรอง" />
            <MonthTable rows={v.monthTable} onPick={pickMonth} />
          </Card>
        </div>
      )}
      <TicketDrawer ticketNo={drawer} onClose={() => setDrawer(null)} />
      <SurveyDetailModal ticketNo={svNo} ticket={svNo ? data?.ticketMap.get(svNo) : null} onClose={() => setSvNo(null)} />
    </StaffShell>
  );
}

/**
 * ยอดเงินบนการ์ดสรุป — เกิน 1 ล้านตัดสตางค์ทิ้ง เพราะเศษสตางค์ไม่มีความหมายที่ยอดขนาดนั้น
 * และทำให้ตัวเลขสั้นพอจะอยู่ในกรอบการ์ดแคบสุด (มือถือ 2 ใบต่อแถว)
 */
function kpiBaht(n: number): string {
  return n >= 1_000_000
    ? Math.round(n).toLocaleString('th-TH')
    : n.toLocaleString('th-TH', { maximumFractionDigits: 2 });
}

/**
 * ตัวเลขยาวขึ้น ตัวอักษรเล็กลงทีละขั้น เพื่อให้อยู่ในกรอบเสมอแม้ยอดโตขึ้นเรื่อยๆ
 * เกณฑ์มาจากการวัดจริงด้วยฟอนต์ของระบบบนการ์ดแคบสุด (ช่องกว้าง 131px)
 *   ≤ 9 ตัว = 104px · 12 ตัวที่ 20px = 124px · 13 ตัวที่ 18px = 122px
 */
function kpiSize(v: string): string {
  if (v.length <= 9) return 'text-[22px] 2xl:text-[24px]';
  if (v.length <= 12) return 'text-[20px]';
  return 'text-[18px]';
}

function statusLabel(st: StatusFilter): string {
  if (st in STATUS_FILTER_LABEL) return STATUS_FILTER_LABEL[st as keyof typeof STATUS_FILTER_LABEL];
  return V2_GROUPS.find((g) => g.key === st)?.label ?? 'ทุกสถานะ';
}

/** ตัวเลขเสริมของแต่ละแท็บ — คิดจาก Ctx เดียวกัน ตัวกรองจึงมีผลทุกที่ */
function extras(c: Ctx) {
  const today = Date.now();
  const costOf = new Map<string, number>(c.d.services.filter((s) => Number(s.repair_cost) > 0).map((s) => [s.ticket_no, Number(s.repair_cost)]));
  const ageOf = (t: DashTicket) => Math.max(0, Math.round((today - new Date(t.request_date).getTime()) / 86400000));

  const pending = c.data.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED' && t.status !== 'REJECTED');
  const oldest = [...pending].sort((a, b) => String(a.request_date).localeCompare(String(b.request_date))).slice(0, 6)
    .map((t) => ({ ...t, age: ageOf(t) }));

  const months = monthRows(c);
  const costByMonth: Record<string, number> = {};
  months.forEach((m) => {
    costByMonth[m.key] = c.data.filter((t) => t.request_date?.slice(0, 7) === m.key).reduce((a, t) => a + (costOf.get(t.ticket_no) || 0), 0);
  });
  const costMonths = months.map((m) => ({ key: m.key, m: m.m, y: m.y, cost: costByMonth[m.key] }));

  // แผนก: ใช้ชุดข้อมูลที่ข้ามตัวกรองแผนก เพื่อให้เทียบกันได้ทั้งตาราง
  const dAll = c.d.tickets.filter((t) => c.pass(t, 'dept'));
  const deptKeys = [...new Set(dAll.map((t) => t.department || 'ไม่ระบุ'))];
  const deptRows = deptKeys.map((dept) => {
    const rows = dAll.filter((t) => (t.department || 'ไม่ระบุ') === dept);
    const sc = rows.map((t) => c.d.survey.get(t.ticket_no)?.score_total).filter((x): x is number => typeof x === 'number');
    return {
      dept, total: rows.length,
      done: rows.filter((t) => t.status === 'DONE').length,
      pending: rows.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED' && t.status !== 'REJECTED').length,
      cost: rows.reduce((a, t) => a + (costOf.get(t.ticket_no) || 0), 0),
      sat: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null,
    };
  }).sort((a, b) => b.total - a.total || a.dept.localeCompare(b.dept));

  const heat = deptRows.slice(0, 12).map((r) => ({
    dept: r.dept,
    cells: months.map((m) => dAll.filter((t) => (t.department || 'ไม่ระบุ') === r.dept && t.request_date?.slice(0, 7) === m.key).length),
    total: r.total,
  }));

  const sAll = c.d.tickets.filter((t) => c.pass(t, 'staff'));
  const staffMap = new Map<string, number>();
  sAll.forEach((t) => { const k = t.staff_name || 'ยังไม่ระบุ'; staffMap.set(k, (staffMap.get(k) || 0) + 1); });
  const staffRows = [...staffMap.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k === 'ยังไม่ระบุ' ? '' : k, label: k, value: n, text: String(n) }));

  const costDeptMap = new Map<string, number>();
  c.data.forEach((t) => { const n = costOf.get(t.ticket_no); if (n) costDeptMap.set(t.department || 'ไม่ระบุ', (costDeptMap.get(t.department || 'ไม่ระบุ') || 0) + n); });
  const costDept = [...costDeptMap.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: k, value: n, text: n.toLocaleString('th-TH') }));

  const inScope = new Map(c.data.map((t) => [t.ticket_no, t]));
  const topCost: CostRow[] = c.d.services
    .filter((s) => Number(s.repair_cost) > 0 && inScope.has(s.ticket_no))
    .map((s) => {
      const t = inScope.get(s.ticket_no)!;
      return { ticket_no: s.ticket_no, issue: t.issue_detail, dept: t.department, date: t.request_date, cost: Number(s.repair_cost) };
    })
    .sort((a, b) => b.cost - a.cost);

  const scored = c.data.map((t) => ({ t, s: c.d.survey.get(t.ticket_no) })).filter((x): x is { t: DashTicket; s: NonNullable<typeof x.s> } => !!x.s);
  const buckets: [string, (n: number) => boolean][] = [
    ['100 คะแนน', (n) => n === 100], ['90–99', (n) => n >= 90 && n < 100], ['80–89', (n) => n >= 80 && n < 90], ['ต่ำกว่า 80', (n) => n < 80],
  ];
  const scoreDist = buckets.map(([label, fn]) => { const n = scored.filter((x) => fn(x.s.score_total)).length; return { key: label, label, value: n, text: String(n) }; });
  const satMonths = months.filter((m) => m.avg != null).map((m) => ({ key: m.key, label: `${MONTH_SHORT[m.m]} ${m.y + 543}`, value: m.avg!, text: m.avg!.toFixed(1) }));
  // ต่ำกว่า KPI = ต้องทบทวน (คะแนนเต็ม 100, KPI ที่ตั้งไว้คือ SURVEY_KPI_THRESHOLD)
  const lowScores = scored.filter((x) => x.s.score_total < SURVEY_KPI_THRESHOLD).sort((a, b) => a.s.score_total - b.s.score_total).slice(0, 8)
    .map((x) => ({ ticket_no: x.t.ticket_no, issue_detail: x.t.issue_detail, requester_name: x.t.requester_name, department: x.t.department, score: x.s.score_total }));

  return {
    costOf, oldest, costMonths, costByMonth, deptRows, heat, staffRows, costDept, topCost, scoreDist, satMonths, lowScores,
    monthTable: months.filter((m) => m.total || m.done || m.open || m.voided || m.sel).map((m) => ({ ...m, cost: costByMonth[m.key] || 0 })),
    full100: scored.filter((x) => x.s.score_total === 100).length,
  };
}

/** ตารางงานที่มีค่าใช้จ่าย — กดหัวคอลัมน์เพื่อเรียง */
interface CostRow { ticket_no: string; issue: string; dept: string; date: string; cost: number }
const COST_COLS: SortCol<CostRow>[] = [
  { key: 'ticket_no', label: 'เลขที่งาน', sortBy: (r) => r.ticket_no, cls: 'px-4' },
  { key: 'issue', label: 'เรื่อง', sortBy: (r) => r.issue },
  { key: 'dept', label: 'แผนก', sortBy: (r) => r.dept },
  { key: 'date', label: 'วันที่แจ้ง', sortBy: (r) => r.date, desc: true },
  { key: 'cost', label: 'บาท', sortBy: (r) => r.cost, align: 'right', desc: true, cls: 'px-4' },
];

function CostTable({ rows, onOpen }: { rows: CostRow[]; onOpen: (no: string) => void }) {
  const { sort, pick, sortRows } = useTableSort(COST_COLS, { key: 'cost', desc: true });
  const sorted = useMemo(() => sortRows(rows), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return <EmptyState title="ไม่มีข้อมูลค่าใช้จ่ายในช่วงนี้" />;
  return (
    <div className="max-h-[360px] overflow-auto">
      <table className="w-full min-w-[620px] text-xs">
        <SortHead cols={COST_COLS} sort={sort} pick={pick} testId="cost" />
        <tbody>
          {sorted.map((r) => (
            <tr key={r.ticket_no} tabIndex={0} onClick={() => onOpen(r.ticket_no)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.ticket_no)}
              className="cursor-pointer border-t border-line/70 hover:bg-brand-pale/60 focus:bg-brand-pale focus:outline-none">
              <td className="num px-4 py-1.5 font-semibold whitespace-nowrap text-brand-d">{r.ticket_no}</td>
              <td className="max-w-0 px-3 py-1.5"><span className="block truncate" title={r.issue}>{r.issue || '—'}</span></td>
              <td className="px-3 py-1.5 whitespace-nowrap text-mute">{r.dept}</td>
              <td className="px-3 py-1.5 whitespace-nowrap">{fmtShortDate(r.date)}</td>
              <td className="num px-4 py-1.5 text-right font-semibold">{fmtBaht(r.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** สรุปตามแผนก — กดชื่อแผนกเพื่อกรองทั้งหน้า, กดหัวคอลัมน์เพื่อเรียง */
interface DeptRow { dept: string; total: number; done: number; pending: number; cost: number; sat: number | null }
const DEPT_COLS: SortCol<DeptRow>[] = [
  { key: 'dept', label: 'แผนก', sortBy: (r) => r.dept, cls: 'px-4' },
  { key: 'total', label: 'ทั้งหมด', sortBy: (r) => r.total, align: 'right', desc: true },
  { key: 'done', label: 'เสร็จสิ้น', sortBy: (r) => r.done, align: 'right', desc: true },
  { key: 'pending', label: 'ค้าง', sortBy: (r) => r.pending, align: 'right', desc: true },
  { key: 'cost', label: 'ค่าใช้จ่าย', sortBy: (r) => r.cost, align: 'right', desc: true },
  { key: 'sat', label: 'คะแนน', sortBy: (r) => r.sat, align: 'right', desc: true, cls: 'px-4' },
];

function DeptTable({ rows, active, onPick }: { rows: DeptRow[]; active: string; onPick: (d: string) => void }) {
  const { sort, pick, sortRows } = useTableSort(DEPT_COLS, { key: 'total', desc: true });
  const sorted = useMemo(() => sortRows(rows), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return <EmptyState title="ไม่มีข้อมูลตามตัวกรอง" />;
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="w-full min-w-[520px] text-xs" data-testid="dept-table">
        <SortHead cols={DEPT_COLS} sort={sort} pick={pick} testId="dept" />
        <tbody>
          {sorted.map((r) => (
            <tr key={r.dept} className={clsx('border-t border-line/70', active === r.dept && 'bg-brand-pale')}>
              <th scope="row" className="px-4 py-1.5 text-left font-medium">
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => onPick(active === r.dept ? '' : r.dept)}>{r.dept}</button>
              </th>
              <td className="num px-3 py-1.5 text-right font-semibold">{r.total}</td>
              <td className="num px-3 py-1.5 text-right">{r.done}</td>
              <td className="num px-3 py-1.5 text-right">{r.pending}</td>
              <td className="num px-3 py-1.5 text-right">{fmtBaht(r.cost)}</td>
              <td className="num px-4 py-1.5 text-right">{r.sat != null ? r.sat.toFixed(1) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** สรุปรายเดือน — ปกติเรียงตามเดือน กดหัวคอลัมน์อื่นเพื่อเรียงใหม่ได้ */
type MonthTableRow = MonthRow & { cost: number };
const MONTH_COLS: SortCol<MonthTableRow>[] = [
  { key: 'key', label: 'เดือน', sortBy: (r) => r.key, cls: 'px-4' },
  { key: 'total', label: 'ทั้งหมด', sortBy: (r) => r.total, align: 'right', desc: true },
  { key: 'done', label: 'เสร็จสิ้น', sortBy: (r) => r.done, align: 'right', desc: true },
  { key: 'open', label: 'ค้าง', sortBy: (r) => r.open, align: 'right', desc: true },
  { key: 'voided', label: 'ยกเลิก', sortBy: (r) => r.voided, align: 'right', desc: true },
  { key: 'cost', label: 'ค่าใช้จ่าย', sortBy: (r) => r.cost, align: 'right', desc: true },
  { key: 'avg', label: 'คะแนนเฉลี่ย', sortBy: (r) => r.avg, align: 'right', desc: true, cls: 'px-4' },
];

function MonthTable({ rows, onPick }: { rows: MonthTableRow[]; onPick: (key: string) => void }) {
  const { sort, pick, sortRows } = useTableSort(MONTH_COLS, { key: 'key', desc: false });
  const sorted = useMemo(() => sortRows(rows), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return <EmptyState title="ไม่มีข้อมูลตามตัวกรอง" />;
  return (
    <div className="overflow-x-auto border-t border-line">
      <table className="w-full min-w-[640px] text-xs" data-testid="month-table">
        <SortHead cols={MONTH_COLS} sort={sort} pick={pick} sticky={false} testId="month" />
        <tbody>
          {sorted.map((m) => (
            <tr key={m.key} className={clsx('border-t border-line/70', m.sel && 'bg-brand-pale')}>
              <th scope="row" className="px-4 py-1.5 text-left font-medium">
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => onPick(m.key)}>{MONTH_SHORT[m.m]} {m.y + 543}</button>
              </th>
              <td className="num px-3 py-1.5 text-right">{m.total}</td>
              <td className="num px-3 py-1.5 text-right">{m.done}</td>
              <td className="num px-3 py-1.5 text-right">{m.open}</td>
              <td className="num px-3 py-1.5 text-right">{m.voided}</td>
              <td className="num px-3 py-1.5 text-right">{fmtBaht(m.cost)}</td>
              <td className="num px-4 py-1.5 text-right">{m.avg != null ? m.avg.toFixed(1) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** จำนวนแถวที่แสดงในรายการงาน (0 = ทั้งหมด) — จำไว้ในเบราว์เซอร์ */
const QUEUE_LIMITS = [10, 25, 0] as const;
type QueueLimit = (typeof QUEUE_LIMITS)[number];
const QUEUE_LIMIT_KEY = 'dash.queueLimit';

function readQueueLimit(): QueueLimit {
  try { const n = Number(window.localStorage.getItem(QUEUE_LIMIT_KEY)); return (QUEUE_LIMITS as readonly number[]).includes(n) && window.localStorage.getItem(QUEUE_LIMIT_KEY) !== null ? (n as QueueLimit) : 10; } catch { return 10; }
}

/** ลำดับขั้นของสถานะ ใช้เรียงคอลัมน์สถานะให้ไล่ตาม flow ไม่ใช่เรียงตามตัวอักษร */
const STATUS_ORDER = ['OPEN', 'MGR_WAIT', 'ICO_WORK', 'ITL_WAIT', 'ITM_WAIT', 'ICO_FINAL', 'DONE', 'REJECTED', 'CANCELLED'];
const PRIORITY_ORDER: Record<string, number> = { URGENT: 2, NORMAL: 1 };

function queueCols(costOf: Map<string, number>): SortCol<DashTicket>[] {
  return [
    { key: 'ticket_no', label: 'เลขที่งาน', sortBy: (t) => t.ticket_no, cls: 'px-4' },
    { key: 'requester', label: 'ผู้แจ้ง / แผนก', sortBy: (t) => t.requester_name, cls: 'px-2' },
    { key: 'cat', label: 'ประเภท', sortBy: (t) => t.job_category ?? '', cls: 'px-2' },
    { key: 'priority', label: 'ความเร่งด่วน', sortBy: (t) => PRIORITY_ORDER[t.priority ?? ''] ?? 0, desc: true, cls: 'px-2' },
    { key: 'status', label: 'สถานะ', sortBy: (t) => STATUS_ORDER.indexOf(t.status), cls: 'px-2' },
    { key: 'staff', label: 'ผู้รับผิดชอบ', sortBy: (t) => t.staff_name ?? '', cls: 'px-2' },
    { key: 'cost', label: 'ค่าใช้จ่าย', sortBy: (t) => costOf.get(t.ticket_no) ?? 0, align: 'right', desc: true, cls: 'px-2' },
    { key: 'date', label: 'วันที่แจ้ง', sortBy: (t) => t.request_date ?? '', align: 'right', desc: true, cls: 'px-4' },
  ];
}

function QueueTable({ rows, costOf, onOpen }: { rows: DashTicket[]; costOf: Map<string, number>; onOpen: (no: string) => void }) {
  const [limit, setLimitState] = useState<QueueLimit>(10);
  useEffect(() => { setLimitState(readQueueLimit()); }, []);
  const setLimit = (n: QueueLimit) => { setLimitState(n); try { window.localStorage.setItem(QUEUE_LIMIT_KEY, String(n)); } catch { /* ignore */ } };

  const cols = useMemo(() => queueCols(costOf), [costOf]);
  const { sort, pick, sortRows } = useTableSort(cols, { key: 'date', desc: true });
  const sorted = useMemo(() => sortRows(rows), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows.length) return <EmptyState icon="📭" title="ไม่มีรายการตามตัวกรอง" hint="ลองเปลี่ยนช่วงเวลา ล้างคำค้น หรือกดรีเซ็ตตัวกรอง" />;
  const cat = (x: string | null) => (x === 'Other' ? 'อื่นๆ' : x || '—');
  const all = limit === 0;
  const shown = all ? sorted.slice(0, 200) : sorted.slice(0, limit);

  return (
    <div>
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 text-xs text-sub">
        <span>แสดง <b className="num text-ink">{shown.length}</b> จาก <b className="num text-ink">{rows.length}</b> รายการ · คลิกหัวคอลัมน์เพื่อเรียง</span>
        <div className="flex items-center gap-1" role="group" aria-label="จำนวนรายการที่แสดง" data-testid="queue-limit">
          <span className="mr-1">แสดง</span>
          {QUEUE_LIMITS.map((n) => (
            <button key={n} type="button" aria-pressed={limit === n} onClick={() => setLimit(n)}
              className={clsx('h-8 rounded-lg border px-2.5 transition', limit === n ? 'border-brand bg-brand-pale font-semibold text-brand-d' : 'border-line hover:border-brand')}>
              {n === 0 ? 'ทั้งหมด' : n}
            </button>
          ))}
        </div>
      </div>
      <div className={clsx('overflow-x-auto', all && 'max-h-[480px] overflow-y-auto print:max-h-none print:overflow-visible')}>
        <table className="w-full min-w-[940px] text-sm" data-testid="queue-table">
          <SortHead cols={cols} sort={sort} pick={pick} sticky={all} testId="queue" />
          <tbody>
            {shown.map((t) => (
              <tr key={t.ticket_no} data-no={t.ticket_no} tabIndex={0} onClick={() => onOpen(t.ticket_no)} onKeyDown={(e) => e.key === 'Enter' && onOpen(t.ticket_no)} className="cursor-pointer border-t border-line/70 hover:bg-brand-pale/60 focus:bg-brand-pale focus:outline-none">
                <td className="num px-4 py-2.5 font-semibold whitespace-nowrap text-brand-d">{t.ticket_no}</td>
                <td className="px-2 py-2.5"><div className="font-medium">{t.requester_name}</div><div className="text-xs text-mute">{t.department}</div></td>
                <td className="px-2 py-2.5 text-xs whitespace-nowrap">{cat(t.job_category)}</td>
                <td className="px-2 py-2.5">{t.priority === 'URGENT' ? <UrgentBadge /> : <span className="text-xs text-sub">{t.priority === 'NORMAL' ? 'ปกติ' : '—'}</span>}</td>
                <td className="px-2 py-2.5"><StatusBadge status={t.status} short /></td>
                <td className="px-2 py-2.5 text-xs whitespace-nowrap text-sub">{t.staff_name || '—'}</td>
                <td className="num px-2 py-2.5 text-right text-xs whitespace-nowrap">{costOf.get(t.ticket_no) ? fmtBaht(costOf.get(t.ticket_no)) : '—'}</td>
                <td className="px-4 py-2.5 text-right text-xs whitespace-nowrap text-sub">{fmtDate(t.request_date)}</td>
              </tr>))}
          </tbody>
        </table>
      </div>
      {all && rows.length > 200 && <p className="border-t border-line px-4 py-2 text-center text-xs text-mute">แสดง 200 รายการแรกจาก {rows.length} — ใช้ตัวกรองเพื่อดูให้แคบลง</p>}
      {!all && rows.length > limit && (
        <button type="button" onClick={() => setLimit(0)} className="no-print block w-full border-t border-line px-4 py-2 text-center text-xs font-medium text-brand-d hover:bg-brand-pale/60" data-testid="queue-show-all">
          ดูทั้งหมด {rows.length} รายการ ↓
        </button>
      )}
    </div>
  );
}

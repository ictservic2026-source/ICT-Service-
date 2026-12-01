'use client';

import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, Clock, Inbox, MessageSquareQuote, PackageSearch, RefreshCw, Smile, Timer, Undo2, Wallet } from 'lucide-react';
import { departmentsOf, type DashData, type DashTicket } from '@/lib/analytics/dashboard';
import { buildLab, monthLabel, personView, rangeKeys, rangeLabel, type LabModel, type RangeMode, type RangeSel } from '@/lib/analytics/lab';
import { JOB_CATEGORIES, STATUS_META, SURVEY_KPI_THRESHOLD } from '@/lib/constants';
import { fmtBaht, fmtShortDate, monthKey } from '@/lib/utils/format';
import { useDashData, useSession } from '@/hooks';
import { StaffShell } from '@/components/layout/StaffShell';
import { Button } from '@/components/ui/Button';
import { PageLoading } from '@/components/ui/Spinner';
import { TicketDrawer } from '@/components/dashboard/TicketDrawer';

type Style = 'A' | 'B' | 'C';
type View = 'main' | 'itl' | 'ico';
const STYLES: { k: Style; label: string; hint: string }[] = [
  { k: 'A', label: 'คลาสสิก', hint: 'โทนเดียวกับแอปตอนนี้' },
  { k: 'B', label: 'ป้ายซ่อม', hint: 'ป้ายแขวน ฟอนต์ Bai Jamjuree' },
  { k: 'C', label: 'ห้องควบคุม', hint: 'พื้นมืด กระชับ ดูบนจอใหญ่' },
];
const VIEWS: { k: View; label: string }[] = [
  { k: 'main', label: 'ภาพรวม (IT Manager)' }, { k: 'itl', label: 'ITL หัวหน้าทีม' }, { k: 'ico', label: 'ICO งานของฉัน' },
];
const MODES: { k: RangeMode; label: string }[] = [
  { k: 'month', label: 'เดือนเดียว' }, { k: 'range', label: 'หลายเดือน' }, { k: 'year', label: 'ทั้งปี' }, { k: 'last12', label: '12 เดือนล่าสุด' },
];

/* ───────── สไตล์: class ของแต่ละชิ้น ───────── */
const S = {
  A: { wrap: 'bg-bg', panel: 'rounded-xl border border-line bg-surface p-4 shadow-card', h: 'text-[15px] font-semibold text-ink', sub: 'text-xs text-sub',
    kpi: 'rounded-xl border border-line bg-surface p-4', num: 'num text-[28px] leading-tight font-semibold text-ink', gap: 'gap-4', fig: 'num' },
  B: { wrap: 'shop', panel: 'tag py-4 pr-5', h: 'disp text-lg font-semibold', sub: 'text-[12.5px] text-[var(--ink-3)]',
    kpi: 'tag py-4 pr-4', num: 'disp field-line pb-1 text-[34px] leading-none font-bold', gap: 'gap-4', fig: 'disp' },
  C: { wrap: 'dark bg-bg text-ink', panel: 'rounded-[4px] border border-line bg-surface p-3', h: 'text-[13px] font-semibold text-sub', sub: 'text-[11.5px] text-mute',
    kpi: 'rounded-[4px] border border-line border-t-2 border-t-brand bg-surface px-3 py-2.5', num: 'num text-[26px] leading-tight font-semibold text-ink', gap: 'gap-2.5', fig: 'num' },
} as const;

const fmtDays = (x: number | null) => (x == null ? '-' : x < 1 ? `${Math.round(x * 24)} ชม.` : `${x.toFixed(x < 10 ? 1 : 0)} วัน`);
const shortBaht = (n: number) => (n >= 1e6 ? `฿${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `฿${(n / 1e3).toFixed(1)}K` : fmtBaht(n));

/** เทียบกับช่วงก่อนหน้า (ความยาวเท่ากัน) — lowerIsBetter สำหรับเวลา/ค่าใช้จ่าย */
function Delta({ now, prev, unit = "", lowerIsBetter, neutral, fmt }: { now: number | null; prev: number | null; unit?: string; lowerIsBetter?: boolean; neutral?: boolean; fmt?: (n: number) => string }) {
  if (now == null || prev == null) return <span className="text-mute">ช่วงก่อนไม่มีข้อมูล</span>;
  const d = now - prev;
  if (Math.abs(d) < 0.05) return <span className="text-mute">เท่ากับช่วงก่อน</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return <span className={neutral ? 'text-sub' : good ? 'text-ok' : 'text-err'}>{d > 0 ? '▲' : '▼'} {fmt ? fmt(Math.abs(d)) : Math.abs(d)}{unit} จากช่วงก่อน</span>;
}

export default function LabDashboards() {
  const { data, snapshot, loading, error, refresh } = useDashData();
  const { user } = useSession();
  const now = useMemo(() => new Date(), []);
  const [style, setStyle] = useState<Style>('A');
  const [view, setView] = useState<View>('main');
  const [range, setRange] = useState<RangeSel>({ mode: 'month', m1: monthKey(now), m2: monthKey(now), year: now.getFullYear() });
  const [dept, setDept] = useState('');
  const [cat, setCat] = useState('');
  const [person, setPerson] = useState('');
  const [drawer, setDrawer] = useState<string | null>(null);
  const [spin, setSpin] = useState(false);

  // จำสไตล์/มุมมองไว้ใน URL เพื่อส่งลิงก์ให้คนอื่นดูแบบเดียวกันได้
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const s = p.get('style'); const v = p.get('view');
    if (s === 'A' || s === 'B' || s === 'C') setStyle(s);
    if (v === 'main' || v === 'itl' || v === 'ico') setView(v);
  }, []);
  useEffect(() => { window.history.replaceState(null, '', `?style=${style}&view=${view}`); }, [style, view]);

  const m = useMemo(() => (data && snapshot ? buildLab(data, snapshot.surveys, snapshot.logs, range, { dept, cat }, now) : null), [data, snapshot, range, dept, cat, now]);
  const months = useMemo(() => {
    if (!data) return [];
    const first = data.tickets.reduce((a, t) => (t.request_date && t.request_date < a ? t.request_date : a), now.toISOString());
    return rangeKeys({ mode: 'range', m1: monthKey(new Date(first)), m2: monthKey(now), year: 0 }, now).reverse();
  }, [data, now]);
  const years = useMemo(() => [...new Set(months.map((k) => Number(k.slice(0, 4))))], [months]);
  const staffNames = useMemo(() => (data ? [...new Set(data.tickets.map((t) => t.staff_name).filter((x): x is string => !!x))].sort() : []), [data]);
  const who = person || (user && staffNames.includes(user.display_name) ? user.display_name : staffNames[0] ?? '');
  const s = S[style];

  return (
    <div className={clsx('min-h-screen', s.wrap)} style={{ ['--c1' as string]: style === 'B' ? '#1d5fd1' : '#1e90e8', ['--c2' as string]: style === 'B' ? '#c2580c' : '#3a4fb8' }}>
      <style>{`.dark [data-chart]{--c1:#20a99a;--c2:#8a7dff}`}</style>
      <StaffShell roles={['ICO', 'ITL', 'ITM', 'ADMIN']} title="ออกแบบ Dashboard" subtitle="หน้าทดลอง ใช้ข้อมูลเดียวกับ Dashboard เดิม" wide
        actions={<Button variant="ghost" size="sm" onClick={async () => { setSpin(true); await refresh(); setSpin(false); }} aria-label="รีเฟรช"><RefreshCw className={clsx('size-4', spin && 'anim-spin')} /></Button>}>
        {/* ── แถบเลือกสไตล์ + มุมมอง ── */}
        <div className="no-print mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-dashed border-line-strong px-3 py-2.5 text-[13px]">
          <Seg label="สไตล์" value={style} onChange={setStyle} items={STYLES.map((x) => ({ k: x.k, label: `${x.k} ${x.label}`, title: x.hint }))} />
          <Seg label="มุมมอง" value={view} onChange={setView} items={VIEWS} />
        </div>

        {error && <p role="alert" className="mb-3 rounded-lg border border-err/40 bg-[var(--err-bg)] p-3 text-sm text-err">โหลดข้อมูลไม่สำเร็จ: {error}</p>}
        {loading || !m || !data ? <PageLoading /> : (
          <div data-chart className={clsx('grid', s.gap, style === 'C' && 'text-[13px]')}>
            {/* ── ตัวกรองช่วงเดือน (มีผลทั้งหน้า) ── */}
            <div className={clsx('flex flex-wrap items-end gap-3', style === 'B' ? 'border-b-2 border-[var(--ink)] pb-3' : '')}>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-sub">ช่วงเวลา</span>
                <div className="flex overflow-hidden rounded-lg border border-line bg-surface" role="group" aria-label="ช่วงเวลา">
                  {MODES.map((x) => (
                    <button key={x.k} type="button" aria-pressed={range.mode === x.k} onClick={() => setRange((r) => ({ ...r, mode: x.k }))}
                      className={clsx('h-9 px-3 text-[13px] font-medium', range.mode === x.k ? 'bg-brand text-on-brand' : 'text-sub hover:bg-surface-2 hover:text-ink')}>{x.label}</button>
                  ))}
                </div>
              </div>
              {(range.mode === 'month' || range.mode === 'range') && (
                <Pick label={range.mode === 'range' ? 'ตั้งแต่' : 'เดือน'} value={range.m1} onChange={(v) => setRange((r) => ({ ...r, m1: v }))} options={months.map((k) => [k, monthLabel(k, false)])} />
              )}
              {range.mode === 'range' && <Pick label="ถึง" value={range.m2} onChange={(v) => setRange((r) => ({ ...r, m2: v }))} options={months.map((k) => [k, monthLabel(k, false)])} />}
              {range.mode === 'year' && <Pick label="ปี" value={String(range.year)} onChange={(v) => setRange((r) => ({ ...r, year: Number(v) }))} options={years.map((y) => [String(y), `${y + 543}`])} />}
              <Pick label="แผนก" value={dept} onChange={setDept} options={[['', 'ทุกแผนก'], ...departmentsOf(data).map((d) => [d, d] as [string, string])]} />
              <Pick label="ประเภทงาน" value={cat} onChange={setCat} options={[['', 'ทุกประเภท'], ...JOB_CATEGORIES.map((c) => [c.value, c.label] as [string, string])]} />
              {view === 'ico' && <Pick label="เจ้าหน้าที่" value={who} onChange={setPerson} options={staffNames.map((n) => [n, n])} />}
              <p className="ml-auto self-center text-[13px] text-sub">
                <b className={clsx('text-ink', s.fig)}>{rangeLabel(range, m.keys)}</b> เทียบกับ {m.prevKeys.length === 1 ? monthLabel(m.prevKeys[0], false) : `${monthLabel(m.prevKeys[0])} ถึง ${monthLabel(m.prevKeys[m.prevKeys.length - 1])}`}
              </p>
            </div>

            {view === 'main' && <MainView m={m} st={style} onOpen={setDrawer} />}
            {view === 'itl' && <ItlView m={m} st={style} onOpen={setDrawer} />}
            {view === 'ico' && (who ? <IcoView d={data} m={m} st={style} name={who} onOpen={setDrawer} /> : <p className="text-sub">ยังไม่มีงานที่ระบุผู้รับผิดชอบ</p>)}
          </div>
        )}
        <TicketDrawer ticketNo={drawer} onClose={() => setDrawer(null)} />
      </StaffShell>
    </div>
  );
}

/* ═════════════ มุมมอง ═════════════ */
type VP = { m: LabModel; st: Style; onOpen: (no: string) => void };

function MainView({ m, st, onOpen }: VP) {
  const s = S[st];
  return (
    <>
      <div className={clsx('grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6', s.gap)}>
        <Kpi st={st} icon={Inbox} label="คำขอเข้ามา" value={m.reqIn} delta={<Delta now={m.reqIn} prev={m.reqPrev} unit=" งาน" neutral />} />
        <Kpi st={st} icon={CheckCircle2} label="ปิดงานแล้ว" value={m.closedIn} delta={<Delta now={m.closedIn} prev={m.closedPrev} unit=" งาน" />} />
        <Kpi st={st} icon={Clock} label="งานค้างตอนนี้" value={m.openNow} delta={<span className={m.urgentNow ? 'text-err' : 'text-mute'}>{m.urgentNow ? `ด่วน ${m.urgentNow} งาน` : 'ไม่มีงานด่วนค้าง'}</span>} />
        <Kpi st={st} icon={Timer} label="เวลาปิดงาน (ค่ากลาง)" value={fmtDays(m.lead)} delta={<Delta now={m.lead} prev={m.leadPrev} lowerIsBetter fmt={(n) => fmtDays(n)} />} />
        <Kpi st={st} icon={Wallet} label="ค่าใช้จ่ายจริง" value={shortBaht(m.cost)} delta={<span className="text-mute">{m.costN} เคส</span>} />
        <Kpi st={st} icon={Smile} label="ความพึงพอใจ" value={m.sat == null ? '-' : m.sat.toFixed(1)} tone={m.sat != null && m.sat >= SURVEY_KPI_THRESHOLD ? 'ok' : undefined}
          delta={<span className="text-mute">{m.satN} ใบ{m.responseRate != null && ` · ตอบ ${Math.round(m.responseRate * 100)}%`}</span>} />
      </div>
      <div className={clsx('grid lg:grid-cols-3', s.gap)}>
        <Panel st={st} title="งานเข้า เทียบ งานปิด รายเดือน" sub="นับงานเข้าจากวันที่แจ้ง และงานปิดจากวันที่ปิด" className="lg:col-span-2"><Trend m={m} st={st} /></Panel>
        <Panel st={st} title={`งานค้างตอนนี้ ${m.openNow} งาน`} sub="นับทั้งระบบ แยกตามขั้นตอน"><Stages m={m} st={st} /></Panel>
      </div>
      <div className={clsx('grid lg:grid-cols-2', s.gap)}>
        <Panel st={st} title="งานที่รอปัจจัยภายนอก" sub="งานค้างที่ช้าเพราะรอจัดซื้อ รออะไหล่ หรือรอคนนอกทีม" icon={PackageSearch}><WaitingList m={m} st={st} onOpen={onOpen} /></Panel>
        <Panel st={st} title="คำติชมล่าสุดจากผู้แจ้ง" sub="จากแบบประเมินในช่วงที่เลือก ใหม่สุดก่อน" icon={MessageSquareQuote}><Comments list={m.comments.slice(0, 6)} st={st} onOpen={onOpen} /></Panel>
      </div>
      <div className={clsx('grid lg:grid-cols-3', s.gap)}>
        <Panel st={st} title="แผนกที่แจ้งมากที่สุด" sub="จำนวนคำขอในช่วงที่เลือก"><HBars rows={m.depts.map(([k, n]) => ({ k, n, text: String(n) }))} st={st} /></Panel>
        <Panel st={st} title="ค่าใช้จ่ายจริงตามแผนก" sub="เฉพาะงานที่มีค่าใช้จ่าย"><HBars rows={m.costByDept.map(([k, n]) => ({ k, n, text: shortBaht(n) }))} st={st} empty="ไม่มีค่าใช้จ่ายในช่วงนี้" /></Panel>
        <Panel st={st} title="ความพึงพอใจรายข้อ" sub={`คะแนนเฉลี่ยเทียบคะแนนเต็ม เป้ารวม ${SURVEY_KPI_THRESHOLD}`}>
          <HBars rows={m.q.map((x) => ({ k: x.short, n: x.avg == null ? 0 : (x.avg / x.max) * 100, text: x.avg == null ? '-' : `${x.avg.toFixed(1)}/${x.max}` }))} st={st} max={100} empty="ยังไม่มีแบบประเมิน" />
        </Panel>
      </div>
      <Panel st={st} title={`รอ IT Manager อนุมัติ ${m.approve.length} งาน`} sub="ทั้งระบบ เรียงจากงานที่รอนานที่สุด"><TicketRows list={m.approve} st={st} onOpen={onOpen} /></Panel>
    </>
  );
}

function ItlView({ m, st, onOpen }: VP) {
  const s = S[st];
  const waitN = m.waiting.reduce((a, w) => a + w.n, 0);
  return (
    <>
      <div className={clsx('grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5', s.gap)}>
        <Kpi st={st} icon={Clock} label="งานค้างตอนนี้" value={m.openNow} delta={<span className={m.urgentNow ? 'text-err' : 'text-mute'}>{m.urgentNow ? `ด่วน ${m.urgentNow} งาน` : 'ไม่มีงานด่วนค้าง'}</span>} />
        <Kpi st={st} icon={Inbox} label="รอ ITL ตรวจ" value={m.itlQueue.length} delta={<span className="text-mute">รายการอยู่ด้านล่าง</span>} />
        <Kpi st={st} icon={Undo2} label="ถูกตีกลับในช่วงนี้" value={m.bounce.tickets}
          delta={<span className="text-mute">{m.bounce.submitted ? `${Math.round((m.bounce.tickets / m.bounce.submitted) * 100)}% ของงานที่ ICO ส่งตรวจ` : 'ยังไม่มีงานส่งตรวจ'}</span>} />
        <Kpi st={st} icon={Timer} label="เวลาปิดงาน (ค่ากลาง)" value={fmtDays(m.lead)} delta={<Delta now={m.lead} prev={m.leadPrev} lowerIsBetter fmt={(n) => fmtDays(n)} />} />
        <Kpi st={st} icon={PackageSearch} label="รอปัจจัยภายนอก" value={waitN} delta={<span className="text-mute">{m.waiting[0] ? `มากสุด: ${m.waiting[0].name}` : 'ไม่มี'}</span>} />
      </div>
      <div className={clsx('grid lg:grid-cols-2', s.gap)}>
        <Panel st={st} title="เวลาที่ใช้ในแต่ละขั้น (ค่ากลาง)" sub="จากงานที่ปิดในช่วงที่เลือก ขั้นที่แท่งยาวสุดคือคอขวด">
          <HBars rows={m.stageTime.map((x) => ({ k: x.label, n: x.med ?? 0, text: x.med == null ? 'ไม่มีข้อมูล' : `${fmtDays(x.med)} (${x.n})` }))} st={st} empty="ยังไม่มีงานปิดในช่วงนี้" />
        </Panel>
        <Panel st={st} title="อายุงานค้าง" sub="นับจากวันที่แจ้งถึงวันนี้ ทั้งระบบ"><HBars rows={m.aging.map((a) => ({ k: a.label, n: a.n, text: `${a.n} งาน`, warn: a.min >= 8 && a.n > 0 }))} st={st} /></Panel>
      </div>
      <div className={clsx('grid lg:grid-cols-2', s.gap)}>
        <Panel st={st} title="ภาระงานรายคน" sub="งานค้างทั้งระบบ และงานปิดในช่วงที่เลือก"><StaffTable m={m} st={st} /></Panel>
        <Panel st={st} title="งานที่รอปัจจัยภายนอก" sub="ช้าเพราะรอจัดซื้อ รออะไหล่ หรือรอคนนอกทีม" icon={PackageSearch}><WaitingList m={m} st={st} onOpen={onOpen} /></Panel>
      </div>
      <div className={clsx('grid lg:grid-cols-2', s.gap)}>
        <Panel st={st} title={`รอ ITL ตรวจ ${m.itlQueue.length} งาน`} sub="เรียงจากงานที่รอนานที่สุด"><TicketRows list={m.itlQueue} st={st} onOpen={onOpen} /></Panel>
        <Panel st={st} title="คำติชมล่าสุดจากผู้แจ้ง" sub="ใช้คุยกับทีม" icon={MessageSquareQuote}><Comments list={m.comments.slice(0, 5)} st={st} onOpen={onOpen} /></Panel>
      </div>
    </>
  );
}

function IcoView({ d, m, st, name, onOpen }: VP & { d: DashData; name: string }) {
  const s = S[st];
  const p = useMemo(() => personView(d, m, name), [d, m, name]);
  return (
    <>
      <div className={clsx('grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6', s.gap)}>
        <Kpi st={st} icon={Inbox} label="ต้องลงมือทำ" value={p.todo.length} delta={<span className="text-mute">งาน ICO ดำเนินการ / รอปิด</span>} />
        <Kpi st={st} icon={Undo2} label="ถูกตีกลับมาแก้" value={p.bounced.length} tone={p.bounced.length ? 'err' : undefined} delta={<span className="text-mute">{p.bounced.length ? 'ทำก่อนงานอื่น' : 'ไม่มี'}</span>} />
        <Kpi st={st} icon={AlertTriangle} label="งานด่วนของฉัน" value={p.urgent.length} tone={p.urgent.length ? 'err' : undefined} delta={<span className="text-mute">ที่ยังไม่ปิด</span>} />
        <Kpi st={st} icon={Clock} label="รอคนอื่น" value={p.waitingOthers.length} delta={<span className="text-mute">รอหัวหน้า / ITL / ITM</span>} />
        <Kpi st={st} icon={CheckCircle2} label="ปิดในช่วงนี้" value={p.closed} delta={<span className="text-mute">ค่ากลาง {fmtDays(p.lead)}</span>} />
        <Kpi st={st} icon={Smile} label="คะแนนจากผู้แจ้ง" value={p.sat == null ? '-' : p.sat.toFixed(1)} tone={p.sat != null && p.sat >= SURVEY_KPI_THRESHOLD ? 'ok' : undefined} delta={<span className="text-mute">{p.satN} ใบ</span>} />
      </div>
      <div className={clsx('grid lg:grid-cols-3', s.gap)}>
        <Panel st={st} title={`งานของ ${name} ที่ยังไม่ปิด ${p.open.length} งาน`} sub="เรียง: ด่วน → ถูกตีกลับ → ค้างนานสุด" className="lg:col-span-2">
          <TicketRows list={p.open.map((x) => x.t)} st={st} onOpen={onOpen} withStatus />
        </Panel>
        <div className={clsx('grid content-start', s.gap)}>
          <Panel st={st} title="ของฉันที่รอปัจจัยภายนอก" icon={PackageSearch}>
            {!p.waiting.length ? <Empty>ไม่มีงานที่รอปัจจัยภายนอก</Empty> : (
              <ul className="grid gap-1.5 text-[13px]">{p.waiting.flatMap((w) => w.items.map((i) => (
                <li key={i.t.ticket_no}><button type="button" onClick={() => onOpen(i.t.ticket_no)} className="flex w-full gap-2 text-left hover:text-brand-d">
                  <span className={clsx('font-semibold text-brand-d', S[st].fig)}>{i.t.ticket_no}</span><span className="flex-1 truncate text-sub">{w.name}</span><span className={S[st].fig}>{i.waited} วัน</span>
                </button></li>
              )))}</ul>
            )}
          </Panel>
          <Panel st={st} title="คำติชมถึงฉัน" icon={MessageSquareQuote}><Comments list={p.comments.slice(0, 4)} st={st} onOpen={onOpen} /></Panel>
        </div>
      </div>
    </>
  );
}

/* ═════════════ ชิ้นส่วน ═════════════ */
function Seg<T extends string>({ label, value, onChange, items }: { label: string; value: T; onChange: (v: T) => void; items: { k: T; label: string; title?: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sub">{label}</span>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {items.map((x) => (
          <button key={x.k} type="button" title={x.title} aria-pressed={value === x.k} onClick={() => onChange(x.k)}
            className={clsx('h-8 rounded-md border px-2.5 font-medium', value === x.k ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-sub hover:text-ink')}>{x.label}</button>
        ))}
      </div>
    </div>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-sub">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-lg border border-line bg-surface px-2 text-[13px] text-ink">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function Panel({ st, title, sub, icon: Icon, className, children }: { st: Style; title: string; sub?: string; icon?: typeof Inbox; className?: string; children: React.ReactNode }) {
  const s = S[st];
  return (
    <section className={clsx(s.panel, 'min-w-0', className)}>
      <h2 className={clsx('flex items-center gap-2', s.h)}>{Icon && st !== 'B' && <Icon className="size-4 text-brand" aria-hidden />}{title}</h2>
      {sub && <p className={clsx('mt-0.5', s.sub)}>{sub}</p>}
      <div className={st === 'C' ? 'mt-2.5' : 'mt-3.5'}>{children}</div>
    </section>
  );
}

function Kpi({ st, icon: Icon, label, value, delta, tone }: { st: Style; icon: typeof Inbox; label: string; value: React.ReactNode; delta?: React.ReactNode; tone?: 'ok' | 'err' }) {
  const s = S[st];
  return (
    <div className={clsx(s.kpi, 'flex min-w-0 flex-col gap-1.5')}>
      <span className={clsx('flex items-center gap-2 font-medium', st === 'C' ? 'text-[12px] text-sub' : 'text-[13px] text-sub')}>
        {st === 'A' && <span className="flex size-7 items-center justify-center rounded-lg bg-brand-pale text-brand-d"><Icon className="size-4" aria-hidden /></span>}
        {label}
      </span>
      <span className={clsx(s.num, tone === 'ok' && '!text-ok', tone === 'err' && '!text-err')}>{value}</span>
      {delta && <span className="text-[12px] leading-snug">{delta}</span>}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-3 text-[13px] text-mute">{children}</p>;

/** แท่งคู่รายเดือน งานเข้า/งานปิด — มี legend, tooltip, และตาราง */
function Trend({ m, st }: { m: LabModel; st: Style }) {
  const max = Math.max(1, ...m.trend.flatMap((t) => [t.in, t.closed]));
  const h = st === 'C' ? 150 : 190;
  return (
    <div>
      <div className="mb-2 flex gap-4 text-[12px] text-sub">
        <span className="flex items-center gap-1.5"><i className="size-3 rounded-sm bg-[var(--c1)]" />งานเข้า</span>
        <span className="flex items-center gap-1.5"><i className="size-3 rounded-sm bg-[var(--c2)]" />งานปิด</span>
      </div>
      <div className="flex items-end gap-[6px] border-b border-line" style={{ height: h }} role="img" aria-label="กราฟงานเข้าและงานปิดรายเดือน ดูตัวเลขได้ในตารางด้านล่าง">
        {m.trend.map((t) => (
          <div key={t.k} tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-sm outline-none focus-visible:bg-surface-2">
            <span className="w-full max-w-5 rounded-t-[4px] bg-[var(--c1)]" style={{ height: `${(t.in / max) * 100}%`, opacity: t.sel ? 1 : 0.35 }} />
            <span className="w-full max-w-5 rounded-t-[4px] bg-[var(--c2)]" style={{ height: `${(t.closed / max) * 100}%`, opacity: t.sel ? 1 : 0.35 }} />
            <span role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border border-line bg-surface px-2 py-1 text-[12px] whitespace-nowrap text-ink opacity-0 shadow-md group-hover:opacity-100 group-focus-visible:opacity-100">
              <b>{monthLabel(t.k, false)}</b><br />งานเข้า {t.in} · งานปิด {t.closed}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[6px] text-center text-[11px] text-mute">{m.trend.map((t) => <span key={t.k} className={clsx('flex-1 truncate', t.sel && 'font-semibold text-ink')}>{monthLabel(t.k)}</span>)}</div>
      <details className="mt-2 text-[12px] text-sub">
        <summary className="cursor-pointer">ดูเป็นตาราง</summary>
        <table className="mt-1.5 w-full"><thead><tr className="text-left"><th className="py-1 font-medium">เดือน</th><th className="font-medium">งานเข้า</th><th className="font-medium">งานปิด</th></tr></thead>
          <tbody>{m.trend.map((t) => <tr key={t.k} className="border-t border-line"><td className="py-1">{monthLabel(t.k, false)}</td><td>{t.in}</td><td>{t.closed}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}

/** แท่งแนวนอนชุดเดียว — สีเดียว (ปริมาณ) แดงเฉพาะแถวที่ต้องระวัง */
function HBars({ rows, st, max, empty = 'ไม่มีข้อมูลในช่วงนี้' }: { rows: { k: string; n: number; text: string; warn?: boolean }[]; st: Style; max?: number; empty?: string }) {
  if (!rows.length || rows.every((r) => !r.n)) return <Empty>{empty}</Empty>;
  const top = max ?? Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className={clsx('grid', st === 'C' ? 'gap-1.5' : 'gap-2.5')}>
      {rows.map((r) => (
        <li key={r.k} className="grid grid-cols-[minmax(84px,34%)_1fr_auto] items-center gap-3 text-[13px]">
          <span className="truncate text-sub" title={r.k}>{r.k}</span>
          <span className={clsx('overflow-hidden rounded-r-[4px] bg-surface-3', st === 'C' ? 'h-2' : 'h-2.5')}>
            <span className={clsx('block h-full rounded-r-[4px]', r.warn ? 'bg-err' : 'bg-[var(--c1)]')} style={{ width: `${Math.max(r.n ? 2 : 0, (r.n / top) * 100)}%` }} />
          </span>
          <span className={clsx('text-right font-semibold whitespace-nowrap text-ink', S[st].fig)}>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** งานค้างตามขั้นตอน — แต่ละสไตล์แสดงต่างกัน */
function Stages({ m, st }: { m: LabModel; st: Style }) {
  const list = m.stages.filter((x) => x.n || x.key !== 'bounce');
  if (st === 'B') {
    return (
      <ul className="rail low grid grid-cols-3 gap-x-2 gap-y-6 pt-3">
        {list.map((x) => (
          <li key={x.key} className="hang"><div className={clsx('tag flex flex-col items-center !px-1 !pt-6 !pb-2 text-center', x.key === 'bounce' && 'bad')}>
            <span className={clsx('disp text-2xl leading-none font-bold', x.key === 'bounce' && 'text-[var(--stop)]')}>{x.n}</span>
            <span className="mt-1 text-[11.5px] leading-tight">{x.label}</span>
          </div></li>
        ))}
      </ul>
    );
  }
  const max = Math.max(1, ...list.map((x) => x.n));
  return (
    <ol className={clsx('grid', st === 'C' ? 'gap-1' : 'gap-2')}>
      {list.map((x, i) => (
        <li key={x.key} className={clsx('grid grid-cols-[22px_1fr_32px] items-center gap-2', st === 'C' ? 'text-[12.5px]' : 'text-[13px]')}>
          <span className="num text-center text-[11px] text-mute">{x.key === 'bounce' ? '↩' : i + 1 - (list.slice(0, i).some((y) => y.key === 'bounce') ? 1 : 0)}</span>
          <span className="relative h-7 overflow-hidden rounded-[4px] bg-surface-2">
            <span className={clsx('absolute inset-y-0 left-0 rounded-[4px]', x.key === 'bounce' ? 'bg-[var(--err-bg)]' : 'bg-brand-pale')} style={{ width: `${(x.n / max) * 100}%` }} />
            <span className={clsx('relative flex h-full items-center px-2', x.key === 'bounce' ? 'text-err' : 'text-ink')}>{x.label}</span>
          </span>
          <span className="num text-right font-semibold">{x.n}</span>
        </li>
      ))}
    </ol>
  );
}

function WaitingList({ m, st, onOpen }: { m: LabModel; st: Style; onOpen: (no: string) => void }) {
  if (!m.waiting.length) return <Empty>ไม่มีงานที่รอปัจจัยภายนอกตอนนี้</Empty>;
  return (
    <ul className="grid gap-2">
      {m.waiting.map((w) => (
        <li key={w.code}>
          <details className="group rounded-md border border-line">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2">
              <span className={clsx('rounded px-1.5 py-0.5 text-[11px] font-medium', w.category === 'PROCUREMENT' ? 'tone-amber' : 'tone-purple')}>{w.category === 'PROCUREMENT' ? 'จัดซื้อ' : 'รอ'}</span>
              <span className="flex-1 font-medium text-ink">{w.name}</span>
              <span className={clsx('font-semibold', S[st].fig)}>{w.n} งาน</span>
              <span className={clsx('w-24 text-right text-[12px]', w.oldest >= 7 ? 'text-err' : 'text-mute')}>นานสุด {w.oldest} วัน</span>
            </summary>
            <ul className="border-t border-line px-3 py-1.5">
              {w.items.map(({ t, waited }) => (
                <li key={t.ticket_no}><button type="button" onClick={() => onOpen(t.ticket_no)} className="flex w-full items-center gap-2 py-1 text-left text-[13px] hover:text-brand-d">
                  <span className={clsx('font-semibold text-brand-d', S[st].fig)}>{t.ticket_no}</span>
                  <span className="flex-1 truncate text-sub">{t.issue_detail}</span>
                  <span className="text-[12px] text-mute">{t.staff_name ?? '-'}</span>
                  <span className={clsx('w-14 text-right', S[st].fig)}>{waited} วัน</span>
                </button></li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

function Comments({ list, st, onOpen }: { list: LabModel['comments']; st: Style; onOpen: (no: string) => void }) {
  if (!list.length) return <Empty>ยังไม่มีคำติชมในช่วงนี้</Empty>;
  return (
    <ul className="grid gap-3">
      {list.map((c) => {
        const ok = c.score >= SURVEY_KPI_THRESHOLD;
        return (
          <li key={c.ticket_no + c.at} className={clsx('grid grid-cols-[48px_1fr] gap-3', st !== 'C' && 'border-b border-line pb-3 last:border-0 last:pb-0')}>
            <span className={clsx('flex h-9 items-center justify-center rounded-md text-[15px] font-bold', ok ? 'tone-green' : c.score >= 75 ? 'tone-amber' : 'tone-red', S[st].fig)} title={`คะแนน ${c.score} จาก 100`}>{c.score}</span>
            <div className="min-w-0">
              <p className="text-[14px] leading-relaxed text-ink">“{c.text}”</p>
              <p className="mt-0.5 text-[12px] text-mute">
                <button type="button" onClick={() => onOpen(c.ticket_no)} className="font-medium text-brand-d hover:underline">{c.ticket_no}</button> {c.dept}{c.staff && `, ดูแลโดย ${c.staff}`}, {fmtShortDate(c.at)}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function TicketRows({ list, st, onOpen, withStatus }: { list: DashTicket[]; st: Style; onOpen: (no: string) => void; withStatus?: boolean }) {
  if (!list.length) return <Empty>ไม่มีงาน</Empty>;
  const age = (t: DashTicket) => Math.floor((Date.now() - new Date(t.request_date).getTime()) / 86_400_000);
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-[13px]">
        <tbody>
          {list.map((t) => (
            <tr key={t.ticket_no} onClick={() => onOpen(t.ticket_no)} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2">
              <td className={clsx('py-2 pr-3 font-semibold whitespace-nowrap text-brand-d', S[st].fig)}>
                {t.priority === 'URGENT' && <span className="mr-1.5 inline-block size-2 rounded-full bg-err align-middle" title="ด่วน" />}
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(t.ticket_no); }} className="hover:underline">{t.ticket_no}</button>
              </td>
              <td className="max-w-0 w-full truncate py-2 pr-3 text-ink" title={t.issue_detail}>{t.issue_detail}</td>
              {withStatus && <td className="py-2 pr-3 whitespace-nowrap"><span className={clsx('rounded-full px-2 py-0.5 text-[11.5px]', `tone-${STATUS_META[t.status].tone}`)}>{STATUS_META[t.status].short}</span></td>}
              <td className="py-2 pr-3 whitespace-nowrap text-sub">{t.department}</td>
              <td className={clsx('py-2 text-right whitespace-nowrap', age(t) >= 7 ? 'text-err' : 'text-mute', S[st].fig)}>{age(t)} วัน</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StaffTable({ m, st }: { m: LabModel; st: Style }) {
  if (!m.staff.length) return <Empty>ยังไม่มีงานที่ระบุผู้รับผิดชอบ</Empty>;
  const max = Math.max(1, ...m.staff.map((x) => x.open));
  return (
    <table className="w-full text-[13px]">
      <thead><tr className="border-b border-line text-left text-[12px] text-sub"><th className="py-1.5 font-medium">เจ้าหน้าที่</th><th className="font-medium">งานค้าง</th><th className="text-right font-medium">ปิดในช่วงนี้</th><th className="text-right font-medium">เวลาปิด (ค่ากลาง)</th><th className="text-right font-medium">คะแนน</th></tr></thead>
      <tbody>
        {m.staff.map((x) => (
          <tr key={x.name} className="border-b border-line last:border-0">
            <td className="py-2 pr-2 text-ink">{x.name}</td>
            <td className="w-[34%] pr-3"><span className="flex items-center gap-2"><span className="h-2 flex-1 overflow-hidden rounded-r-[4px] bg-surface-3"><span className="block h-full rounded-r-[4px] bg-[var(--c1)]" style={{ width: `${(x.open / max) * 100}%` }} /></span><b className={clsx('w-6 text-right', S[st].fig)}>{x.open}</b></span></td>
            <td className={clsx('text-right', S[st].fig)}>{x.closed}</td>
            <td className={clsx('text-right', S[st].fig)}>{fmtDays(x.med)}</td>
            <td className={clsx('text-right', S[st].fig, x.sat != null && x.sat < SURVEY_KPI_THRESHOLD && 'text-err')}>{x.sat == null ? '-' : x.sat.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

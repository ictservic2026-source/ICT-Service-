'use client';
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useRouter, useSearchParams } from 'next/navigation';
import { BarChart3, ListChecks, RefreshCw, Search } from 'lucide-react';
import type { Role } from '@/types';
import { groupOf, type DashTicket } from '@/lib/analytics/dashboard';
import { JOB_CATEGORIES, ROLE_PORTAL, STATUS_META, STATUS_ORDER, WAITING_WS_CATEGORIES, WAITING_WS_CODES } from '@/lib/constants';
import { useDashData, useSession } from '@/hooks';
import { StaffShell } from '@/components/layout/StaffShell';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { PageLoading } from '@/components/ui/Spinner';
import { TicketModal } from '@/components/tickets/TicketModal';
import { SurveyDetailModal } from '@/components/tickets/SurveyDetail';
import { MONTH_SHORT, fmtEstimate, monthKey } from '@/lib/utils/format';
import type { Row } from './TicketTable';
import { WorkList, dueOf } from './WorkList';
import { PortalOverview } from './PortalOverview';

/** กล่องงาน (แท็บ) ของแต่ละบทบาท — test ตัดสินว่างานอยู่กล่องนี้ไหม · next = ขั้นถัดไปที่แสดงท้ายแถว */
export interface StatCard {
  key: string; label: string; tone: string;
  test: (t: DashTicket, d: { bounced: boolean; waiting?: boolean }) => boolean;
  next?: string;
  /** นับเป็น "งานที่ต้องทำ" ในแถบสรุปวันนี้ */
  todo?: boolean;
  /** งานในกล่องนี้ที่ยังรอของ/PR ไม่นับเป็น "ต้องทำ" (ยังทำต่อไม่ได้) แต่ยังนับใน "ด่วน" และ "เลยวันที่ต้องการ" */
  holdWhenWaiting?: boolean;
}

/** ตัวเลขบนแถบสรุปวันนี้ — กดแล้วรายการด้านล่างแสดงงานชุดเดียวกับที่นับ */
const TODAY_LABEL = { '@todo': 'ต้องทำ', '@urgent': 'ด่วน', '@late': 'เลยวันที่ต้องการ' } as const;
type TodayKey = keyof typeof TODAY_LABEL;
const isTodayKey = (k: string): k is TodayKey => k in TODAY_LABEL;

/** จอกว้างพอวางรายการคู่กับแผงใบงานไหม (≥1280px) */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1280px)');
    const f = () => setWide(m.matches);
    f(); m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return wide;
}

/**
 * หน้างานของแต่ละบทบาท (ICO / ITL / IT Manager) — โครงเดียวกัน ต่างกันที่ config ของกล่องงาน
 * แถบสรุปวันนี้ → แท็บกล่องงาน + ค้นหา/ตัวกรองแถวเดียว → รายการงาน (ซ้าย) + ใบงาน (ขวา, จอ ≥1280px)
 * ใบงานใช้ TicketModal เดิมทั้งหมด (ฟอร์ม ปุ่มอนุมัติ/ตีกลับ คุยในทีม ผลพิจารณา) จอเล็กเปิดเป็นหน้าต่างเหมือนเดิม
 */
export function PortalPage({ role, title, subtitle, listStatuses, includeBounced, cards, showCost, withOverview, roles }: {
  role: Role; title: string; subtitle: string; listStatuses: string[]; includeBounced?: boolean; cards: StatCard[]; showCost?: boolean; withOverview?: boolean; roles: Role[];
}) {
  const { data, snapshot, loading, error, refresh } = useDashData();
  const { user } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const wide = useWide();
  const [view, setView] = useState<'overview' | 'list'>('list');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [cat, setCat] = useState('');
  const [month, setMonth] = useState(''); // '' = ทุกเดือน, หรือ YYYY-MM ของวันที่แจ้ง
  const [costF, setCostF] = useState<'' | 'paid' | 'est' | 'none'>(''); // กรองตามค่าใช้จ่าย — ใช้ตรวจ/ย้อนกลับไปลงยอดจริง
  const [card, setCard] = useState(cards[0]?.key ?? '');
  const [openNo, setOpenNo] = useState<string | null>(null);
  const [svNo, setSvNo] = useState<string | null>(null);
  const [spin, setSpin] = useState(false);

  const qOpen = params.get('open');
  const qTab = params.get('tab') === 'log' ? 'log' : undefined; // จากกระดิ่ง → เปิดแท็บประวัติ/ทีมทันที
  useEffect(() => { if (qOpen) { setOpenNo(qOpen); setView('list'); setCard(''); } }, [qOpen]);
  const closeModal = () => { setOpenNo(null); if (qOpen) router.replace(ROLE_PORTAL[role]); };

  const master = snapshot?.workStatus;
  const waitingCodes = useMemo(() => new Set(master?.length ? master.filter((m) => WAITING_WS_CATEGORIES.includes(m.category)).map((m) => m.code) : WAITING_WS_CODES), [master]);

  const rows: Row[] = useMemo(() => {
    if (!data) return [];
    return data.tickets
      .map((t) => {
        const b = groupOf(data, t) === 'bounce';
        const svc = data.svcMap.get(t.ticket_no);
        return { t, bounced: b, waiting: !!t.work_status && waitingCodes.has(t.work_status), survey: data.survey.get(t.ticket_no) ?? null, cost: svc?.repair_cost ?? null, estimate: fmtEstimate(svc?.cost_estimate_min, svc?.cost_estimate_max) || undefined } as Row & { waiting: boolean };
      })
      .filter((r) => listStatuses.includes(r.t.status) || (includeBounced && r.bounced));
  }, [data, listStatuses, includeBounced, waitingCodes]);

  const monthOf = (d?: string | null) => (d ? monthKey(new Date(d)) : '');
  const monthOptions = useMemo(() => {
    const set = new Set(rows.map((r) => monthOf(r.t.request_date)).filter(Boolean));
    return [...set].sort().reverse().map((k) => { const [y, m] = k.split('-').map(Number); return { key: k, label: `${MONTH_SHORT[m - 1]} ${y + 543}` }; });
  }, [rows]);
  const inMonth = useMemo(() => rows.filter((r) => !month || monthOf(r.t.request_date) === month), [rows, month]);
  const counts = useMemo(() => Object.fromEntries(cards.map((c) => [c.key, inMonth.filter((r) => c.test(r.t, r)).length])), [cards, inMonth]);

  // แถบสรุปวันนี้: งานในกล่อง todo ของบทบาทนี้ — ตัวเลขและรายการที่กดดูมาจากชุดเดียวกันเสมอ
  const today = useMemo(() => {
    const mine = rows.map((r) => ({ r, boxes: cards.filter((c) => c.todo && c.test(r.t, r)) })).filter((x) => x.boxes.length);
    const held = (x: (typeof mine)[number]) => !!(x.r as Row & { waiting?: boolean }).waiting && x.boxes.every((c) => c.holdWhenWaiting);
    const nos = (xs: typeof mine) => new Set(xs.map((x) => x.r.t.ticket_no));
    return {
      '@todo': nos(mine.filter((x) => !held(x))),
      '@urgent': nos(mine.filter((x) => x.r.t.priority === 'URGENT')),
      '@late': nos(mine.filter((x) => dueOf(x.r.t.required_date, x.r.t.status).tone === 'late')),
      held: mine.filter(held).length,
    };
  }, [rows, cards]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const c = cards.find((x) => x.key === card);
    return inMonth.filter((r) => {
      if (c && !c.test(r.t, r)) return false;
      if (isTodayKey(card) && !today[card].has(r.t.ticket_no)) return false;
      if (status && r.t.status !== status) return false;
      if (cat && r.t.job_category !== cat) return false;
      if (costF === 'paid' && !(Number(r.cost) > 0)) return false;
      if (costF === 'est' && (Number(r.cost) > 0 || !r.estimate)) return false;
      if (costF === 'none' && (Number(r.cost) > 0 || r.estimate)) return false;
      if (s && !`${r.t.ticket_no} ${r.t.requester_name} ${r.t.department} ${r.t.issue_detail} ${r.t.asset_id ?? ''}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [inMonth, q, status, cat, costF, card, cards, today]);
  const costSum = useMemo(() => filtered.reduce((a, r) => a + (Number(r.cost) || 0), 0), [filtered]);

  // แผงใบงานเปิดเมื่อกดแถวเท่านั้น — เปลี่ยนกล่อง/ตัวกรองจนงานที่เปิดอยู่ไม่อยู่ในรายการแล้ว ให้ปิดแผง
  useEffect(() => {
    if (!wide || view !== 'list' || !openNo || openNo === qOpen) return;
    if (!filtered.some((r) => r.t.ticket_no === openNo)) setOpenNo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wide, view, filtered]);
  // กดแถวเดิมซ้ำ = ปิดแผง (จอกว้าง)
  const pick = (no: string) => setOpenNo((cur) => (wide && cur === no ? null : no));
  const panelOpen = wide && !!openNo;

  const nextOf = (r: Row) => cards.find((c) => c.next && c.test(r.t, r))?.next ?? '';
  const greet = (() => { const h = new Date().getHours(); return h < 12 ? 'สวัสดีตอนเช้า' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น'; })();
  const anyFilter = !!(q || status || cat || month || costF);
  const clearFilters = () => { setQ(''); setStatus(''); setCat(''); setMonth(''); setCostF(''); };
  // กดตัวเลขบนแถบสรุป: ล้างตัวกรองก่อน เพื่อให้จำนวนในรายการเท่ากับตัวเลขที่กด · กดซ้ำ = กลับกล่องแรก
  const pickToday = (k: TodayKey) => { clearFilters(); setCard(card === k ? cards[0]?.key ?? '' : k); };

  return (
    <StaffShell roles={roles} title={title} subtitle={subtitle} wide
      actions={<>
        {withOverview && (
          <Button variant="ghost" size="sm" onClick={() => setView(view === 'list' ? 'overview' : 'list')} data-testid="toggle-overview">
            {view === 'list' ? <><BarChart3 className="size-4" />ภาพรวม</> : <><ListChecks className="size-4" />กล่องงาน</>}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={async () => { setSpin(true); await refresh(); setSpin(false); }} aria-label="รีเฟรช" data-testid="refresh"><RefreshCw className={clsx('size-4', spin && 'anim-spin')} /></Button>
      </>}>
      {error && <p role="alert" className="mb-3 rounded-xl border border-err/40 bg-[var(--err-bg)] p-3 text-sm text-err">โหลดข้อมูลไม่สำเร็จ: {error}</p>}
      {loading || !data || !snapshot ? <PageLoading /> : view === 'overview' && withOverview ? (
        <PortalOverview data={data} month={month} onMonth={setMonth} months={monthOptions} onGo={(c) => { setCard(cards.some((x) => x.key === c) ? c : (c === 'itl' || c === 'itm') && cards.some((x) => x.key === 'others') ? 'others' : ''); setView('list'); }} onOpen={setOpenNo} />
      ) : (
        <div className="space-y-4">
          {/* ───── สรุปวันนี้ ───── */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-sub">{greet} {user?.display_name ? `คุณ${user.display_name}` : ''} · {today['@todo'].size ? `มีงานที่ต้องทำ ${today['@todo'].size} งาน` : 'ไม่มีงานค้างที่ต้องทำ'}{today.held ? ` · รอของ / PR อีก ${today.held} งาน` : ''}</p>
            <div className="flex flex-wrap gap-2" data-testid="today-strip">
              {([['@todo', 'bg-brand'], ['@urgent', 'bg-err'], ['@late', 'bg-warn']] as const).map(([k, dot]) => (
                <button key={k} type="button" aria-pressed={card === k} onClick={() => pickToday(k)} data-testid={`today-${k.slice(1)}`} title={`ดูรายการ: ${TODAY_LABEL[k]}`}
                  className={clsx('inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[13px] text-sub transition', card === k ? 'border-brand bg-brand-pale' : 'border-line bg-surface hover:bg-surface-3')}>
                  <span aria-hidden className={clsx('size-2 rounded-full', dot)} />{TODAY_LABEL[k]}<b className="num text-base text-ink">{today[k].size}</b>
                </button>
              ))}
            </div>
          </div>

          {/* ───── กล่องงาน + ค้นหา/ตัวกรอง ───── */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface p-1.5 shadow-card">
            <div role="tablist" aria-label="กล่องงาน" className="flex flex-wrap gap-0.5" data-testid="stat-cards">
              {[...cards, { key: '', label: 'ทั้งหมด', tone: '', test: () => true } as StatCard].map((c) => {
                const on = card === c.key;
                const n = c.key ? counts[c.key] ?? 0 : inMonth.length;
                return (
                  <button key={c.key || 'all'} type="button" role="tab" aria-selected={on} onClick={() => setCard(c.key)} data-testid={`card-${c.key || 'all'}`}
                    className={clsx('inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm transition', on ? 'bg-brand font-semibold text-on-brand' : 'font-medium text-sub hover:bg-surface-3 hover:text-ink')}>
                    {c.label}
                    <span className={clsx('num rounded-full px-1.5 text-xs font-bold', on ? 'bg-white/25 text-on-brand' : 'bg-brand-pale text-brand-d')}>{n}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pr-1">
              <div className="relative w-[220px]">
                <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่ ชื่อ แผนก ปัญหา" className="h-9! pl-9" aria-label="ค้นหา" data-testid="search" />
              </div>
              <Select value={month} onChange={(e) => setMonth(e.target.value)} className="h-9! w-auto! text-[13px]" aria-label="เดือน" data-testid="filter-month">
                <option value="">ทุกเดือน</option>
                {monthOptions.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </Select>
              <Select value={cat} onChange={(e) => setCat(e.target.value)} className="h-9! w-auto! text-[13px]" aria-label="ประเภทงาน" data-testid="filter-cat">
                <option value="">ทุกประเภท</option>
                {JOB_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
              {(
                <Select value={costF} onChange={(e) => setCostF(e.target.value as typeof costF)} className="h-9! w-auto! text-[13px]" aria-label="ค่าใช้จ่าย" data-testid="filter-cost">
                  <option value="">ทุกค่าใช้จ่าย</option>
                  <option value="paid">มีค่าใช้จ่าย (ยอดจริง)</option>
                  <option value="est">รอยอดจริง (มีแต่ประมาณการ)</option>
                  <option value="none">ไม่มีค่าใช้จ่าย</option>
                </Select>
              )}
              <Select value={status} onChange={(e) => setStatus(e.target.value)} className="h-9! w-auto! text-[13px]" aria-label="สถานะ" data-testid="filter-status">
                <option value="">ทุกสถานะ</option>
                {STATUS_ORDER.filter((s) => listStatuses.includes(s)).map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
              </Select>
              {anyFilter && <Button variant="ghost" size="sm" onClick={clearFilters}>ล้าง</Button>}
            </div>
          </div>

          {/* ───── รายการ + ใบงาน ───── */}
          <div className={clsx('grid items-start gap-4', panelOpen && 'grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]')}>
            <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card" aria-label="รายการงาน">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                <h2 className="text-[15px] font-semibold">{isTodayKey(card) ? TODAY_LABEL[card] : cards.find((c) => c.key === card)?.label ?? 'ทั้งหมด'}</h2>
                <span className="text-xs text-mute">{filtered.length} งาน{costSum > 0 ? ` · ค่าใช้จ่ายรวม ${costSum.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} บาท` : ''} · กดงานเพื่อเปิดใบงาน</span>
              </div>
              <WorkList rows={filtered} master={snapshot.workStatus} selected={panelOpen ? openNo : null} onOpen={pick} nextLabel={nextOf} showCost={showCost} onSurvey={setSvNo} />
            </section>
            {panelOpen && <TicketModal key={openNo} ticketNo={openNo!} portal={role} onClose={closeModal} inline initialTab={openNo === qOpen ? qTab : undefined} />}
          </div>
        </div>
      )}
      {(!wide || view === 'overview') && openNo && <TicketModal ticketNo={openNo} portal={role} onClose={closeModal} initialTab={openNo === qOpen ? qTab : undefined} />}
      <SurveyDetailModal ticketNo={svNo} ticket={svNo ? data?.ticketMap.get(svNo) : null} onClose={() => setSvNo(null)} />
    </StaffShell>
  );
}

'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { RefreshCw } from 'lucide-react';
import { V2_GROUPS, groupOf } from '@/lib/analytics/dashboard';
import { STATUS_META, SURVEY_ITEMS, SURVEY_KPI_THRESHOLD } from '@/lib/constants';
import { MONTH_SHORT, fmtBaht, fmtEstimate, monthKey } from '@/lib/utils/format';
import { useDashData, useSession } from '@/hooks';
import { StaffShell } from '@/components/layout/StaffShell';
import { Button } from '@/components/ui/Button';
import { PageLoading } from '@/components/ui/Spinner';
import { TicketModal } from '@/components/tickets/TicketModal';
import { TicketDrawer } from '@/components/dashboard/TicketDrawer';
import { PreviewBar } from '@/components/preview/PreviewBar';
import type { Survey } from '@/types';

const MONTH_LONG = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const split = (k: string) => k.split('-').map(Number) as [number, number];
const longLabel = (k: string) => { const [y, m] = split(k); return `${MONTH_LONG[m - 1]} ${y + 543}`; };
const prevKey = (k: string) => { const [y, m] = split(k); return monthKey(new Date(y, m - 2, 1)); };
const kOf = (iso?: string | null) => (iso ? monthKey(new Date(iso)) : '');
const STEP_NO: Record<string, number> = { open: 1, ico: 2, itl: 3, itm: 4, final: 5 };

/** ช่องในใบสรุปงาน: ชื่อช่องเล็ก + ค่าบนเส้นประแบบฟอร์มกระดาษ */
function Field({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: React.ReactNode; tone?: 'go' | 'warn' }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-[var(--ink-3)]">{label}</dt>
      <dd className={clsx('field-line disp mt-1 pb-1 text-[40px] leading-none font-bold', tone === 'go' && 'text-[var(--go)]')}>{value}</dd>
      {note && <dd className="mt-1.5 text-[12.5px] text-[var(--ink-2)]">{note}</dd>}
    </div>
  );
}

function diffNote(now: number, before: number) {
  if (!before) return 'เดือนก่อนไม่มีคำขอ';
  const d = now - before;
  return d ? `${d > 0 ? 'มากกว่า' : 'น้อยกว่า'}เดือนก่อน ${Math.abs(d)} งาน` : 'เท่ากับเดือนก่อน';
}

/** Dashboard — ดีไซน์ทดลอง "ป้ายซ่อม": ราวป้ายเดือน → ใบสรุปงาน → ราวป้ายงานค้างตามขั้นตอน */
export default function PreviewDashboard() {
  const { data, snapshot, loading, error, refresh } = useDashData();
  const { user } = useSession();
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [open, setOpen] = useState<string | null>(null);
  const [spin, setSpin] = useState(false);

  const v = useMemo(() => {
    if (!data || !snapshot) return null;
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - 11 + i, 1)));
    const inM = (k: string) => data.tickets.filter((t) => kOf(t.request_date) === k);
    const series = months.map((k) => ({ k, total: inM(k).length }));
    const cur = inM(month); const prev = inM(prevKey(month));
    const pending = data.tickets.filter((t) => STATUS_META[t.status]?.pending);
    const stages = V2_GROUPS.filter((g) => g.key !== 'done').map((g) => ({ ...g, n: pending.filter((t) => groupOf(data, t) === g.key).length })).filter((s) => s.n || s.key !== 'bounce');
    const costRows = data.services.filter((s) => Number(s.repair_cost) > 0 && kOf(data.ticketMap.get(s.ticket_no)?.request_date) === month);
    const sv = snapshot.surveys.filter((s: Survey) => kOf(s.created_at) === month);
    const q = SURVEY_ITEMS.map((it) => {
      const vals = sv.map((s) => s[`score_q${it.n}` as keyof Survey] as number);
      return { ...it, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
    });
    const depts = Object.entries(cur.reduce<Record<string, number>>((a, t) => { const d = t.department || 'ไม่ระบุ'; a[d] = (a[d] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const done = cur.filter((t) => t.status === 'DONE').length;
    return {
      months, series,
      total: cur.length, prevTotal: prev.length, done, curOpen: cur.filter((t) => STATUS_META[t.status]?.pending).length,
      urgent: pending.filter((t) => t.priority === 'URGENT').length, pendingN: pending.length, stages,
      cost: costRows.reduce((a, s) => a + Number(s.repair_cost), 0), costN: costRows.length,
      sat: sv.length ? sv.reduce((a, s) => a + s.score_total, 0) / sv.length : null, satN: sv.length, q, depts,
      approve: data.tickets.filter((t) => t.status === 'ITM_WAIT').sort((a, b) => a.request_date.localeCompare(b.request_date)),
    };
  }, [data, snapshot, month]);

  const canApprove = user?.role === 'ITM' || user?.role === 'ADMIN';
  const h2 = 'disp text-xl font-semibold';
  const panel = 'tag py-5 pr-5';

  return (
    <StaffShell roles={['ICO', 'ITL', 'ITM', 'ADMIN']} title="สรุปงานประจำเดือน" subtitle={longLabel(month)} wide
      actions={<Button variant="ghost" size="sm" onClick={async () => { setSpin(true); await refresh(); setSpin(false); }} aria-label="รีเฟรช"><RefreshCw className={clsx('size-4', spin && 'anim-spin')} /></Button>}>
      <PreviewBar back="/dashboard" backLabel="Dashboard เดิม" />
      {error && <p role="alert" className="mb-3 border-l-4 border-[var(--stop)] bg-[var(--paper)] p-3 text-sm text-[var(--stop)]">โหลดข้อมูลไม่สำเร็จ: {error}</p>}
      {loading || !v ? <PageLoading /> : (
        <div className="grid gap-10">
          {/* ───── ราวป้ายเดือน: ป้ายเหลือง = เดือนที่กำลังดู ───── */}
          <nav aria-label="เลือกเดือน" className="rail low">
            <ul className="grid grid-cols-6 gap-x-2 gap-y-6 pt-3 md:grid-cols-12">
              {v.series.map((s) => {
                const on = s.k === month; const [y, m] = split(s.k);
                return (
                  <li key={s.k} className="hang">
                    <button type="button" onClick={() => setMonth(s.k)} aria-pressed={on} aria-label={`${longLabel(s.k)} ${s.total} งาน`}
                      className={clsx('tag flex w-full flex-col items-center !px-1 !pt-6 !pb-2', on && 'sel')}>
                      <span className="disp text-[22px] leading-none font-bold">{s.total}</span>
                      <span className={clsx('mt-1 text-[11.5px]', on ? 'font-semibold' : 'text-[var(--ink-3)]')}>{MONTH_SHORT[m - 1]} {String(y + 543).slice(2)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* ───── ใบสรุปงานของเดือน ───── */}
          <section aria-labelledby="sum-h" className="tag py-6 pr-6 sm:pr-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 id="sum-h" className="disp text-[28px] font-bold">ใบสรุปงาน {longLabel(month)}</h2>
              <span className="text-[13px] text-[var(--ink-3)]">นับจากวันที่แจ้งงาน</span>
            </div>
            <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
              <Field label="รับคำขอเข้ามา" value={v.total} note={diffNote(v.total, v.prevTotal)} />
              <Field label="ปิดงานแล้ว" value={v.done} tone="go" note={v.total ? `${Math.round((v.done / v.total) * 100)}% ของคำขอเดือนนี้` : 'ยังไม่มีคำขอ'} />
              <Field label="ยังไม่ปิด" value={v.curOpen} note="จากคำขอของเดือนนี้" />
              <Field label="ค่าใช้จ่ายจริง" value={v.cost ? fmtBaht(v.cost) : '฿0'} note={`${v.costN} เคสที่มีค่าใช้จ่าย`} />
            </dl>
          </section>

          {/* ───── ราวป้ายงานค้างตามขั้นตอน (ทั้งระบบ) ───── */}
          <section aria-labelledby="flow-h">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="flow-h" className={h2}>งานที่ยังแขวนอยู่ตอนนี้ {v.pendingN} งาน</h2>
              <Link href="/preview/queue" className="text-[14px] font-medium text-[var(--cobalt)] underline-offset-2 hover:underline">เปิดบอร์ดงาน</Link>
            </div>
            <p className="text-[13px] text-[var(--ink-3)]">นับทั้งระบบ ไม่ขึ้นกับเดือนที่เลือก เรียงตามขั้นตอนงาน</p>
            <ul className="rail mt-2 grid grid-cols-3 gap-x-3 gap-y-8 pt-4 md:grid-cols-7">
              {v.stages.map((s) => (
                <li key={s.key} className="hang">
                  <Link href="/preview/queue" className={clsx('tag flex h-full flex-col items-center text-center', s.key === 'bounce' && 'bad')}>
                    <span className="text-[12px] text-[var(--ink-3)]">{s.key === 'bounce' ? 'ต้องแก้ไข' : `ขั้นที่ ${STEP_NO[s.key]}`}</span>
                    <span className={clsx('disp mt-1 text-[40px] leading-none font-bold', s.key === 'bounce' && 'text-[var(--stop)]')}>{s.n}</span>
                    <span className="mt-2 text-[13px] leading-tight font-medium">{s.label}</span>
                  </Link>
                </li>
              ))}
              <li className="hang">
                <Link href="/preview/queue?chip=urgent" className={clsx('tag flex h-full flex-col items-center text-center', v.urgent > 0 && 'warn')}>
                  <span className={clsx('text-[12px]', v.urgent ? 'font-medium' : 'text-[var(--ink-3)]')}>ทุกขั้นตอน</span>
                  <span className="disp mt-1 text-[40px] leading-none font-bold">{v.urgent}</span>
                  <span className="mt-2 text-[13px] leading-tight font-medium">งานด่วน</span>
                </Link>
              </li>
            </ul>
          </section>

          {/* ───── รออนุมัติ / แผนก / ความพึงพอใจ ───── */}
          <div className="grid gap-4 lg:grid-cols-3">
            <section aria-labelledby="ap-h" className={panel}>
              <h2 id="ap-h" className={h2}>รอ IT Manager อนุมัติ <span className="disp text-[var(--ink-3)]">{v.approve.length}</span></h2>
              <p className="text-[13px] text-[var(--ink-3)]">เรียงจากงานที่รอนานที่สุด</p>
              <ul className="mt-3 grid max-h-80 gap-2 overflow-y-auto pr-1">
                {!v.approve.length && <li className="text-[14px] text-[var(--ink-2)]">ไม่มีงานรออนุมัติ</li>}
                {v.approve.map((t) => {
                  const s = data!.svcMap.get(t.ticket_no);
                  const money = Number(s?.repair_cost) > 0 ? fmtBaht(s!.repair_cost) : fmtEstimate(s?.cost_estimate_min, s?.cost_estimate_max);
                  return (
                    <li key={t.ticket_no}>
                      <button type="button" onClick={() => setOpen(t.ticket_no)} className="block w-full rounded-md border border-[var(--rule)] px-3 py-2.5 text-left transition hover:border-[var(--cobalt)] hover:bg-[var(--cobalt-pale)] focus-visible:outline-2 focus-visible:outline-[var(--cobalt)]">
                        <span className="flex items-center gap-2 text-[12.5px]">
                          <span className="disp font-semibold text-[var(--cobalt)]">{t.ticket_no}</span>
                          <span className="truncate text-[var(--ink-3)]">{t.department}</span>
                          {money && <span className="disp ml-auto shrink-0 font-semibold">{money}</span>}
                        </span>
                        <span className="mt-1 line-clamp-2 text-[13px] font-medium">{t.issue_detail}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {!canApprove && v.approve.length > 0 && <p className="mt-2 text-[12px] text-[var(--ink-3)]">คุณเปิดดูได้อย่างเดียว การอนุมัติทำได้เฉพาะ IT Manager และผู้ดูแลระบบ</p>}
            </section>

            <section aria-labelledby="dp-h" className={panel}>
              <h2 id="dp-h" className={h2}>แผนกที่แจ้งมากที่สุด</h2>
              <p className="text-[13px] text-[var(--ink-3)]">{longLabel(month)}</p>
              {!v.depts.length ? <p className="mt-3 text-[14px] text-[var(--ink-2)]">ไม่มีคำขอในเดือนนี้</p> : (
                <ol className="mt-4 grid gap-2.5">
                  {v.depts.map(([d, n]) => (
                    <li key={d} className="grid grid-cols-[100px_1fr_28px] items-center gap-3 text-[14px]">
                      <span className="truncate text-[var(--ink-2)]" title={d}>{d}</span>
                      <span className="h-3 rounded-sm bg-[var(--surface-3)]"><span className="block h-full rounded-sm bg-[var(--cobalt)]" style={{ width: `${(n / v.depts[0][1]) * 100}%` }} /></span>
                      <b className="disp text-right">{n}</b>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section aria-labelledby="sv-h" className={panel}>
              <h2 id="sv-h" className={h2}>ความพึงพอใจของผู้แจ้ง</h2>
              <p className="text-[13px] text-[var(--ink-3)]">{v.satN} ใบใน{longLabel(month)} เป้าหมาย {SURVEY_KPI_THRESHOLD} คะแนนขึ้นไป</p>
              {v.sat == null ? <p className="mt-3 text-[14px] text-[var(--ink-2)]">ยังไม่มีแบบประเมินในเดือนนี้</p> : (
                <>
                  <div className="mt-3 flex items-center gap-4">
                    <span className={clsx('disp text-[48px] leading-none font-bold', v.sat >= SURVEY_KPI_THRESHOLD && 'text-[var(--go)]')}>{v.sat.toFixed(1)}</span>
                    <span className={clsx('stamp', v.sat >= SURVEY_KPI_THRESHOLD ? 'text-[var(--go)]' : 'text-[var(--stop)]')}>
                      {v.sat >= SURVEY_KPI_THRESHOLD ? 'ผ่านเป้า' : `ขาดอีก ${(SURVEY_KPI_THRESHOLD - v.sat).toFixed(1)}`}
                    </span>
                  </div>
                  <dl className="mt-4 grid gap-1.5 text-[13px]">
                    {v.q.map((x) => (
                      <div key={x.n} className="flex items-baseline gap-2 border-b border-dotted border-[var(--rule)] pb-1">
                        <dt className="flex-1 text-[var(--ink-2)]">{x.label}</dt>
                        <dd className="disp font-semibold">{x.avg == null ? '-' : x.avg.toFixed(1)}<span className="font-normal text-[var(--ink-3)]">/{x.max}</span></dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </section>
          </div>
        </div>
      )}
      {open && canApprove && <TicketModal ticketNo={open} portal="ITM" onClose={() => { setOpen(null); refresh(); }} />}
      {!canApprove && <TicketDrawer ticketNo={open} onClose={() => setOpen(null)} />}
    </StaffShell>
  );
}

'use client';
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Star } from 'lucide-react';
import type { WorkStatusMaster } from '@/types';
import { SURVEY_KPI_THRESHOLD } from '@/lib/constants';
import { fmtBaht } from '@/lib/utils/format';
import { Badge, StatusBadge, UrgentBadge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { WsBadge } from '@/components/tickets/WorkStatus';
import type { Row } from './TicketTable';

const CLOSED = ['DONE', 'CANCELLED', 'REJECTED'];
const DAY = 86400000;

/** วันที่ต้องการเทียบกับวันนี้ (เวลาไทย) → ข้อความ + โทน */
export function dueOf(required: string | null | undefined, status: string): { text: string; tone: 'late' | 'soon' | 'ok' | 'none' } {
  if (CLOSED.includes(status)) return { text: '', tone: 'none' };
  if (!required) return { text: 'ไม่ระบุวันที่ต้องการ', tone: 'none' };
  const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })).getTime();
  const d = Math.round((new Date(required.slice(0, 10)).getTime() - today) / DAY);
  if (d < 0) return { text: `เลยมา ${-d} วัน`, tone: 'late' };
  if (d === 0) return { text: 'ต้องการวันนี้', tone: 'late' };
  if (d <= 2) return { text: `เหลือ ${d} วัน`, tone: 'soon' };
  return { text: `เหลือ ${d} วัน`, tone: 'ok' };
}
const DUE_CLS = { late: 'bg-[var(--err-bg)] text-[var(--err-fg)]', soon: 'bg-[var(--warn-bg)] text-[var(--warn-fg)]', ok: 'bg-surface-3 text-sub', none: 'text-mute' };

/** เรียง: งานที่ยังไม่ปิด (ด่วนก่อน แล้วใกล้กำหนดก่อน) → งานที่ปิดแล้ว (ล่าสุดก่อน) */
function rank(r: Row) {
  if (CLOSED.includes(r.t.status)) return 1e13 - new Date(r.t.request_date).getTime() / 1000;
  const due = r.t.required_date ? new Date(r.t.required_date).getTime() / DAY : 1e6;
  return (r.t.priority === 'URGENT' ? 0 : 1e7) + due;
}

type SortKey = 'smart' | 'req' | 'date' | 'no' | 'cost';
type Sort = { k: SortKey; dir: 1 | -1 };
const SORT_KEY = 'ict-worklist-sort';
/** ทิศทางเริ่มต้นเมื่อกดฟิลด์ครั้งแรก: วันที่ต้องการ = ใกล้ก่อน · อื่น ๆ = ใหม่/มากก่อน */
const FIRST_DIR: Record<SortKey, 1 | -1> = { smart: 1, req: 1, date: -1, no: -1, cost: -1 };
const noNum = (no: string) => { const m = /^ICT-(\d{4})-(\d+)$/i.exec(no); return m ? Number(m[1]) * 1e6 + Number(m[2]) : 0; };
const time = (d?: string | null) => (d ? new Date(d).getTime() : NaN);
function sortValue(r: Row, k: SortKey): number {
  if (k === 'smart') return rank(r);
  if (k === 'req') return time(r.t.required_date);
  if (k === 'date') return time(r.t.request_date);
  if (k === 'no') return noNum(r.t.ticket_no);
  return r.cost != null && r.cost > 0 ? Number(r.cost) : NaN;
}

/**
 * รายการงานของหน้าเจ้าหน้าที่ (แทนตาราง) — แต่ละแถวบอกกำหนดส่ง สถานะ สถานะหน้างาน และขั้นถัดไปของบทบาทนี้
 * กดแถว = เลือกงาน (จอกว้างแสดงในแผงขวา / จอเล็กเปิดหน้าต่างใบงาน)
 */
export function WorkList({ rows, master, selected, onOpen, nextLabel, showCost, onSurvey, pageSize = 25 }: {
  rows: Row[]; master: WorkStatusMaster[]; selected?: string | null; onOpen: (no: string) => void;
  nextLabel?: (r: Row) => string; showCost?: boolean; onSurvey?: (no: string) => void; pageSize?: number;
}) {
  const [sort, setSort] = useState<Sort>({ k: 'smart', dir: 1 });
  // จำการเรียงที่เลือกไว้ในเครื่องนี้
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(SORT_KEY) || 'null'); if (v && v.k in FIRST_DIR && (v.dir === 1 || v.dir === -1) && (v.k !== 'cost' || showCost)) setSort(v); } catch { /* ignore */ } }, [showCost]);
  const choose = (k: SortKey) => setSort((cur) => {
    const next: Sort = cur.k === k && k !== 'smart' ? { k, dir: cur.dir === 1 ? -1 : 1 } : { k, dir: FIRST_DIR[k] };
    try { localStorage.setItem(SORT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });
  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const x = sortValue(a, sort.k), y = sortValue(b, sort.k);
    if (Number.isNaN(x) !== Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1; // ไม่มีค่าไว้ท้ายเสมอ
    const d = Number.isNaN(x) ? 0 : (x - y) * sort.dir;
    return d || rank(a) - rank(b);
  }), [rows, sort]);
  const FIELDS: { k: SortKey; label: string; up: string; down: string }[] = [
    { k: 'smart', label: 'ด่วน + ใกล้กำหนดก่อน', up: '', down: '' },
    { k: 'req', label: 'วันที่ต้องการ', up: 'ใกล้ก่อน', down: 'ไกลก่อน' },
    { k: 'date', label: 'วันที่แจ้ง', up: 'เก่าก่อน', down: 'ใหม่ก่อน' },
    { k: 'no', label: 'เลขที่งาน', up: 'น้อยก่อน', down: 'มากก่อน' },
    ...(showCost ? [{ k: 'cost' as SortKey, label: 'ค่าใช้จ่าย', up: 'น้อยก่อน', down: 'มากก่อน' }] : []),
  ];
  const [limit, setLimit] = useState(pageSize);
  useEffect(() => setLimit(pageSize), [rows, pageSize]);

  if (!rows.length) return <EmptyState icon="📭" title="ไม่มีงานในกล่องนี้" hint="ลองดูกล่องอื่น หรือเปลี่ยนคำค้นหา / ตัวกรอง" />;
  return (
    <div data-testid="ticket-table">
      <div role="group" aria-label="เรียงรายการ" className="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2 px-3 py-2" data-testid="sort-bar">
        <span className="mr-1 text-xs text-mute">เรียงตาม</span>
        {FIELDS.map((f) => {
          const on = sort.k === f.k;
          const hint = on && f.k !== 'smart' ? (sort.dir === 1 ? f.up : f.down) : '';
          return (
            <button key={f.k} type="button" onClick={() => choose(f.k)} aria-pressed={on} data-testid={`sort-${f.k}`}
              title={f.k === 'smart' ? 'งานด่วนก่อน แล้วเรียงตามวันที่ต้องการ' : `กดซ้ำเพื่อสลับ ${f.up} / ${f.down}`}
              className={clsx('inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs transition',
                on ? 'border-brand bg-brand-pale font-semibold text-brand-d' : 'border-line bg-surface text-sub hover:border-brand-line hover:text-ink')}>
              {f.label}
              {on && f.k !== 'smart' && (sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
              {hint && <span className="font-normal">· {hint}</span>}
            </button>
          );
        })}
      </div>
      <ul className="divide-y divide-line/70">
        {sorted.slice(0, limit).map((r) => {
          const { t, bounced, survey, cost, estimate } = r;
          const due = dueOf(t.required_date, t.status);
          const on = selected === t.ticket_no;
          const next = nextLabel?.(r);
          return (
            <li key={t.ticket_no}>
              <button type="button" onClick={() => onOpen(t.ticket_no)} aria-pressed={on} aria-label={`${t.ticket_no} ${t.issue_detail}`}
                data-testid="ticket-row" data-no={t.ticket_no} data-status={t.status} data-bounced={bounced || undefined}
                className={clsx('grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 text-left transition',
                  on ? 'bg-brand-pale' : 'hover:bg-surface-2')}>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-sub">
                    <b className="num text-[13px] text-brand-d">{t.ticket_no}</b>
                    <span className="truncate">{t.requester_name} · {t.department}</span>
                    {t.priority === 'URGENT' && <UrgentBadge />}
                    {t.work_owner === 'ITL' && <Badge tone="orange">ส่งตรง ITL</Badge>}
                  </span>
                  <span className="line-clamp-1 text-sm font-semibold text-ink">{t.issue_detail}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={t.status} bounced={bounced} short />
                    <WsBadge master={master} code={t.work_status} small />
                    {showCost && (cost != null && cost > 0
                      ? <span className="num rounded-md bg-surface-3 px-1.5 py-0.5 text-[11px] font-semibold text-ink">{fmtBaht(cost)}</span>
                      : estimate ? <span className="num rounded-md bg-surface-3 px-1.5 py-0.5 text-[11px] text-sub" title="ค่าใช้จ่ายประมาณการ ยังไม่ใช่ยอดจริง">≈ {estimate}</span> : null)}
                  </span>
                </span>
                <span className="flex flex-col items-end justify-between gap-1.5">
                  {due.text && <span className={clsx('rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', DUE_CLS[due.tone])}>{due.text}</span>}
                  {survey
                    ? <span role="link" tabIndex={-1} onClick={(e) => { if (onSurvey) { e.stopPropagation(); onSurvey(t.ticket_no); } }}
                        className={clsx('inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap', survey.score_total >= SURVEY_KPI_THRESHOLD ? 'text-ok' : 'text-warn')}>
                        <Star className="size-3" aria-hidden />ประเมิน {survey.score_total}
                      </span>
                    : next ? <span className="text-xs font-semibold whitespace-nowrap text-brand">{next}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {sorted.length > limit && (
        <div className="border-t border-line p-3 text-center">
          <button type="button" onClick={() => setLimit((n) => n + pageSize)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand-d hover:bg-brand-pale">
            แสดงเพิ่ม ({sorted.length - limit} งาน)
          </button>
        </div>
      )}
    </div>
  );
}

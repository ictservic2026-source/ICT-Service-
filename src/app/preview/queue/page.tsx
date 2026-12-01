'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { RefreshCw, Search, X } from 'lucide-react';
import type { Role } from '@/types';
import { groupOf, V2_GROUPS, type DashTicket, type GroupKey } from '@/lib/analytics/dashboard';
import { JOB_CATEGORIES, STATUS_META, WORK_STATUS_FALLBACK } from '@/lib/constants';
import { daysBetween, fmtShortDate } from '@/lib/utils/format';
import { useDashData, useSession } from '@/hooks';
import { StaffShell } from '@/components/layout/StaffShell';
import { Button } from '@/components/ui/Button';
import { PageLoading } from '@/components/ui/Spinner';
import { TicketModal } from '@/components/tickets/TicketModal';
import { PreviewBar } from '@/components/preview/PreviewBar';

/** ลำดับเลนบนบอร์ด = ลำดับขั้นตอนงานจริง (ไม่รวมเสร็จสิ้น ซึ่งแสดงเป็นแถบสรุปท้ายบอร์ด) */
const LANES = V2_GROUPS.filter((g) => g.key !== 'done');
/** เลขขั้นตอนบนหัวเลน (เลนถูกตีกลับไม่ใช่ขั้นตอน จึงไม่มีเลข) */
const STEP_NO: Partial<Record<GroupKey, number>> = { open: 1, ico: 2, itl: 3, itm: 4, final: 5 };
const isPending = (t: DashTicket) => STATUS_META[t.status]?.pending ?? false;
const ageOf = (t: DashTicket) => daysBetween(t.request_date, new Date().toISOString()) ?? 0;

function portalFor(role: Role, t: DashTicket): Role {
  if (role !== 'ADMIN') return role;
  if (t.status === 'ITL_WAIT') return 'ITL';
  if (t.status === 'ITM_WAIT') return 'ITM';
  return 'ICO';
}
const wsName = (code: string | null) => (code ? WORK_STATUS_FALLBACK.find((w) => w.code === code) : null);

/** คิวงาน — ดีไซน์ทดลอง "บอร์ดป้ายงาน": หนึ่งเลนต่อหนึ่งขั้นตอน ป้ายเหลือง = ด่วน */
export default function PreviewQueue() {
  const { data, loading, error, refresh } = useDashData();
  const { user } = useSession();
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [cat, setCat] = useState('');
  const [only, setOnly] = useState<'' | 'urgent' | 'mine'>('');
  const [open, setOpen] = useState<string | null>(null);
  const [spin, setSpin] = useState(false);

  useEffect(() => { const c = new URLSearchParams(window.location.search).get('chip'); if (c === 'urgent' || c === 'mine') setOnly(c); }, []);

  const me = user?.display_name ?? '';
  const lanes = useMemo(() => {
    if (!data) return null;
    const s = q.trim().toLowerCase();
    const list = data.tickets.filter((t) => {
      if (!isPending(t)) return false;
      if (dept && t.department !== dept) return false;
      if (cat && t.job_category !== cat) return false;
      if (only === 'urgent' && t.priority !== 'URGENT') return false;
      if (only === 'mine' && ![t.staff_name, t.ico_name, t.itl_name, t.itm_name].includes(me)) return false;
      if (s && !`${t.ticket_no} ${t.requester_name} ${t.department} ${t.issue_detail} ${t.asset_id ?? ''} ${t.staff_name ?? ''}`.toLowerCase().includes(s)) return false;
      return true;
    });
    const by = new Map<GroupKey, DashTicket[]>(LANES.map((l) => [l.key, []]));
    for (const t of list) { const g = groupOf(data, t); if (g && by.has(g)) by.get(g)!.push(t); }
    for (const arr of by.values()) arr.sort((a, b) => Number(b.priority === 'URGENT') - Number(a.priority === 'URGENT') || a.request_date.localeCompare(b.request_date));
    const doneRecent = data.tickets.filter((t) => t.status === 'DONE' && t.closed_at && (daysBetween(t.closed_at, new Date().toISOString()) ?? 99) <= 7).length;
    return { by, total: list.length, urgent: list.filter((t) => t.priority === 'URGENT').length, doneRecent };
  }, [data, q, dept, cat, only, me]);

  const depts = useMemo(() => data ? [...new Set(data.tickets.map((t) => t.department).filter(Boolean))].sort() : [], [data]);
  const field = 'h-9 rounded-md border border-[var(--rule)] bg-[var(--paper)] px-2.5 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--cobalt)]';
  const toggle = (k: 'urgent' | 'mine', label: string, n?: number) => (
    <button type="button" aria-pressed={only === k} onClick={() => setOnly(only === k ? '' : k)}
      className={clsx('h-9 rounded-md border px-3 text-[13px] font-medium',
        only === k ? (k === 'urgent' ? 'border-[var(--signal)] bg-[var(--signal)] text-[#3d2e00]' : 'border-[var(--cobalt)] bg-[var(--cobalt)] text-white') : 'border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:text-[var(--ink)]')}>
      {label}{n != null && <span className="disp ml-1.5 font-semibold">{n}</span>}
    </button>
  );

  return (
    <StaffShell roles={['ICO', 'ITL', 'ITM', 'ADMIN']} title="บอร์ดงาน" subtitle="งานที่ยังไม่ปิด แยกตามขั้นตอน" wide
      actions={<Button variant="ghost" size="sm" onClick={async () => { setSpin(true); await refresh(); setSpin(false); }} aria-label="รีเฟรช"><RefreshCw className={clsx('size-4', spin && 'anim-spin')} /></Button>}>
      <PreviewBar back={user ? ({ ICO: '/ico', ITL: '/itl', ITM: '/itm', ADMIN: '/ico' } as const)[user.role] : '/ico'} backLabel="หน้างานเดิม" />
      {error && <p role="alert" className="mb-3 border-l-4 border-[var(--stop)] bg-[var(--paper)] p-3 text-sm text-[var(--stop)]">โหลดข้อมูลไม่สำเร็จ: {error}</p>}
      {loading || !lanes ? <PageLoading /> : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[240px] flex-1">
              <span className="sr-only">ค้นหา</span>
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--ink-3)]" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่งาน ผู้แจ้ง แผนก หรือปัญหา" className={clsx(field, 'w-full pr-8 pl-8')} />
              {q && <button type="button" onClick={() => setQ('')} aria-label="ล้างคำค้น" className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--ink-3)] hover:text-[var(--ink)]"><X className="size-4" /></button>}
            </label>
            <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="แผนก" className={field}>
              <option value="">ทุกแผนก</option>{depts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="ประเภทงาน" className={field}>
              <option value="">ทุกประเภท</option>{JOB_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            {toggle('urgent', 'เฉพาะงานด่วน', lanes.urgent)}
            {toggle('mine', 'เฉพาะของฉัน')}
          </div>

          {/* บอร์ด: เลื่อนแนวนอนได้เมื่อจอแคบ */}
          <div className="-mx-4 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6">
            <ol className="grid min-w-[1100px] auto-cols-fr grid-flow-col gap-3">
              {LANES.map((l) => {
                const items = lanes.by.get(l.key) ?? [];
                if (l.key === 'bounce' && !items.length) return null;
                return (
                  <li key={l.key} className="flex min-w-0 flex-col" aria-labelledby={`lane-${l.key}`}>
                    <h2 id={`lane-${l.key}`} className={clsx('flex items-baseline gap-2 border-b-2 pb-1.5', l.key === 'bounce' ? 'border-[var(--stop)]' : 'border-[var(--ink)]')}>
                      <span className="disp text-[13px] font-semibold text-[var(--ink-3)]">{l.key === 'bounce' ? '↩' : STEP_NO[l.key]}</span>
                      <span className={clsx('disp flex-1 truncate text-[15px] font-semibold', l.key === 'bounce' && 'text-[var(--stop)]')}>{l.label}</span>
                      <span className="disp text-xl font-bold">{items.length}</span>
                    </h2>
                    <ul className="mt-2.5 flex max-h-[calc(100vh-290px)] min-h-[200px] flex-col gap-2 overflow-y-auto pr-1">
                      {!items.length && <li className="py-6 text-center text-[13px] text-[var(--ink-3)]">ว่าง</li>}
                      {items.map((t) => {
                        const age = ageOf(t); const ws = wsName(t.work_status);
                        const urgent = t.priority === 'URGENT';
                        return (
                          <li key={t.ticket_no}>
                            <button type="button" onClick={() => setOpen(t.ticket_no)} className={clsx('tag block w-full py-2.5 pr-3 text-left', urgent && 'urgent')}
                              aria-label={`${t.ticket_no} ${urgent ? 'ด่วน ' : ''}${t.issue_detail}`}>
                              <span className="flex items-center gap-2">
                                <span className="disp text-[12.5px] font-semibold text-[var(--cobalt)]">{t.ticket_no}</span>
                                {urgent && <span className="rounded-sm bg-[var(--signal)] px-1.5 text-[11px] font-bold text-[#3d2e00]">ด่วน</span>}
                                <span className={clsx('disp ml-auto text-[12px] font-semibold', age >= 3 ? 'text-[var(--stop)]' : 'text-[var(--ink-3)]')} title={`แจ้งเมื่อ ${fmtShortDate(t.request_date)}`}>{age} วัน</span>
                              </span>
                              <span className="mt-1 line-clamp-2 text-[13px] leading-snug font-medium">{t.issue_detail}</span>
                              <span className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
                                <span className="truncate">{t.requester_name}, {t.department}</span>
                              </span>
                              {(t.staff_name || ws) && (
                                <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                                  {t.staff_name && <span className="rounded-sm bg-[var(--cobalt-pale)] px-1.5 py-px text-[var(--cobalt-d)]">{t.staff_name}</span>}
                                  {ws && ws.category !== 'PROGRESS' && <span className="rounded-sm bg-[var(--signal-pale)] px-1.5 py-px text-[var(--signal-ink)]">{ws.name_th}</span>}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ol>
          </div>
          <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-[var(--ink-2)]">
            <span>งานเปิดอยู่ <b className="disp">{lanes.total}</b> งาน</span>
            <span>ปิดไปใน 7 วันที่ผ่านมา <b className="disp text-[var(--go)]">{lanes.doneRecent}</b> งาน</span>
            <span>ตัวเลขมุมขวาของป้าย = จำนวนวันตั้งแต่แจ้ง (3 วันขึ้นไปเป็นสีแดง)</span>
            <Link href="/dashboard" className="font-medium text-[var(--cobalt)] hover:underline">ดูงานที่ปิดแล้วทั้งหมดใน Dashboard</Link>
          </p>
        </>
      )}
      {open && user && data?.ticketMap.get(open) && (
        <TicketModal ticketNo={open} portal={portalFor(user.role, data.ticketMap.get(open)!)} onClose={() => { setOpen(null); refresh(); }} />
      )}
    </StaffShell>
  );
}

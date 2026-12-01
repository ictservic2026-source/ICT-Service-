'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { ArrowRight, Trash2 } from 'lucide-react';
import { PUBLIC_STATUS_LABEL, PUBLIC_STATUS_NOW, PUBLIC_STEPS, PUBLIC_STEP_OF, WORK_STATUS_FALLBACK } from '@/lib/constants';
import { fmtShortDate } from '@/lib/utils/format';
import { forgetMyTickets, readMyTickets, type MyTicket } from '@/lib/utils/myTickets';
import { useServices } from '@/hooks';
import type { TicketStatus } from '@/types';

interface Row extends MyTicket {
  status: TicketStatus | null;
  workStatus: string | null;
}

/**
 * สถานะงานที่ช่วยอธิบายว่าทำไมงานยังไม่เสร็จ (รออะไหล่ / รอสั่งซื้อ / รอผู้ใช้)
 * ขั้นที่กำลังลงมือทำอยู่ (PROGRESS) ไม่ต้องบอกซ้ำ เพราะป้ายสถานะบอกไปแล้ว
 */
function workStatusLabel(code: string | null): string | null {
  const m = code ? WORK_STATUS_FALLBACK.find((w) => w.code === code) : null;
  return m && (m.category === 'PROCUREMENT' || m.category === 'WAITING') ? m.name_th : null;
}

/**
 * "งานที่แจ้งจากเครื่องนี้" — ผู้แจ้งไม่ได้ล็อกอิน ระบบจึงไม่รู้ว่างานไหนเป็นของใคร
 * เครื่องจะจำเฉพาะงานที่แจ้งจากเบราว์เซอร์นี้ไว้ให้กดดูต่อได้ (localStorage)
 */
export function MyTickets() {
  const svc = useServices();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    const saved = readMyTickets().slice(0, 3);
    if (!saved.length) { setRows([]); return; }
    if (!svc) return;
    let alive = true;
    (async () => {
      const out = await Promise.all(saved.map(async (t): Promise<Row> => {
        if (!t.track_token) return { ...t, status: null, workStatus: null };
        try {
          const v = await svc.actions.getPublic('track', t.track_token);
          return { ...t, status: v?.ticket.status ?? null, workStatus: v?.service?.work_status ?? null };
        } catch {
          return { ...t, status: null, workStatus: null };
        }
      }));
      if (alive) setRows(out);
    })().catch(() => { if (alive) setRows(saved.map((t) => ({ ...t, status: null, workStatus: null }))); });
    return () => { alive = false; };
  }, [svc]);

  if (!rows?.length) return null;

  return (
    <section className="rounded-xl border border-line bg-surface p-5 shadow-card sm:col-span-2 lg:col-span-3" aria-labelledby="mine-h" data-testid="my-tickets">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="mine-h" className="text-base font-bold text-ink">งานที่แจ้งจากเครื่องนี้</h2>
          <p className="text-xs text-sub">เครื่องนี้จำไว้ให้กดดูต่อได้ — ถ้าเปลี่ยนเครื่อง ใช้เลขที่งานคู่กับอีเมลค้นหาได้เหมือนเดิม</p>
        </div>
        <button type="button" onClick={() => { forgetMyTickets(); setRows([]); }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs text-sub hover:bg-surface-2 hover:text-ink">
          <Trash2 className="size-3.5" aria-hidden />ล้างรายการ
        </button>
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((t) => {
          const pos = t.status ? PUBLIC_STEP_OF[t.status] : 0;
          const ws = workStatusLabel(t.workStatus);
          const body = (
            <>
              <span className="flex items-start justify-between gap-2">
                <span className="num text-xs font-bold text-brand-d">{t.ticket_no}</span>
                {t.status && <span className="shrink-0 rounded-full bg-brand-pale px-2 py-0.5 text-[11px] font-semibold text-brand-d">{PUBLIC_STATUS_LABEL[t.status]}</span>}
              </span>
              <span className="line-clamp-2 text-sm font-medium text-ink">{t.issue_detail}</span>
              <span className="flex gap-1" aria-hidden>
                {PUBLIC_STEPS.map((s, i) => <span key={s} className={clsx('h-1.5 flex-1 rounded-full', i < pos ? 'bg-brand' : 'bg-surface-3')} />)}
              </span>
              <span className="text-[11px] text-sub">
                {t.status ? PUBLIC_STATUS_NOW[t.status] : `แจ้งเมื่อ ${fmtShortDate(t.request_date)}`}{ws ? ` · ${ws}` : ''}
              </span>
            </>
          );
          const cls = 'flex h-full flex-col gap-2 rounded-xl border border-line bg-surface-2 p-3 text-left transition hover:border-brand';
          return (
            <li key={t.ticket_no}>
              {t.track_token
                ? <Link href={`/track/${t.track_token}`} className={cls}>{body}<span className="mt-auto inline-flex items-center gap-1 text-xs font-semibold text-brand-d">ดูความคืบหน้า <ArrowRight className="size-3.5" aria-hidden /></span></Link>
                : <div className={cls}>{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

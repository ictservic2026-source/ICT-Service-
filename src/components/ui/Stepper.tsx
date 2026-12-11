import clsx from 'clsx';
import { Check } from 'lucide-react';
import { TICKET_STEPS } from '@/lib/constants';
import type { TicketLog, TicketStatus } from '@/types';

/** บันทึกล่าสุดที่ทำให้งานถูกยกเลิก/ไม่อนุมัติ — ใช้บอกว่าใครยกเลิก และเพราะอะไร */
export function endLogOf(logs: TicketLog[], status: TicketStatus): TicketLog | undefined {
  if (status !== 'CANCELLED' && status !== 'REJECTED') return undefined;
  return [...logs].reverse().find((l) => l.status === status);
}

/** ตัวบอกความคืบหน้า (TK_STEPS ของ dashboard.js เดิม) — REJECTED/CANCELLED แสดงเป็นแถบแจ้งเตือน */
export function Stepper({ status, bounced, endLog }: { status: TicketStatus; bounced?: boolean; endLog?: TicketLog }) {
  if (status === 'REJECTED' || status === 'CANCELLED') {
    // บอกตามประวัติจริง: ใครยกเลิก/ไม่อนุมัติ และเหตุผล — ไม่ระบุตัวบทบาทตายตัว
    const title = status === 'REJECTED' ? 'หัวหน้างานไม่อนุมัติคำขอนี้' : 'งานนี้ถูกยกเลิก';
    return <div className="rounded-xl border border-err/30 bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-fg)]">
      <p className="font-medium">{title}{endLog?.action_by ? <> · โดย {endLog.action_by}</> : null}</p>
      {endLog?.comment ? <p className="mt-0.5">เหตุผล: {endLog.comment}</p> : null}
    </div>;
  }
  const steps = TICKET_STEPS;
  const cur = status === 'MGR_WAIT' ? 0 : steps.findIndex((s) => s.status === status);
  return (
    <ol className="flex items-start gap-1" aria-label="ความคืบหน้าของงาน">
      {steps.map((s, i) => {
        const done = i < cur || status === 'DONE';
        const now = i === cur && status !== 'DONE';
        return (
          <li key={s.status} className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
            <div className="flex w-full items-center">
              <span className={clsx('h-0.5 flex-1', i === 0 ? 'bg-transparent' : done || now ? 'bg-brand' : 'bg-line')} />
              <span className={clsx('flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                done ? 'bg-brand text-on-brand' : now ? (bounced ? 'bg-err text-white ring-4 ring-err/20' : 'bg-brand text-on-brand ring-4 ring-brand/20') : 'bg-surface-3 text-mute')}>
                {done ? <Check className="size-4" aria-hidden /> : i + 1}
              </span>
              <span className={clsx('h-0.5 flex-1', i === steps.length - 1 ? 'bg-transparent' : done ? 'bg-brand' : 'bg-line')} />
            </div>
            <span className={clsx('text-[11px] leading-tight', now ? 'font-semibold text-ink' : 'text-sub')}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { HelpCircle, Laptop, LogIn, Monitor, Mouse, Printer, Users, Wifi } from 'lucide-react';
import { Brand } from '@/components/layout/Brand';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { TrackLookup } from '@/components/portal/TrackLookup';
import { PreviewBar } from '@/components/preview/PreviewBar';
import { PUBLIC_STATUS_NOW, PUBLIC_STEPS, PUBLIC_STEP_OF, REQUEST_CATEGORIES, WORK_STATUS_FALLBACK } from '@/lib/constants';
import { fmtShortDate } from '@/lib/utils/format';
import { readMyTickets, type MyTicket } from '@/lib/utils/myTickets';
import { useServices } from '@/hooks';
import type { JobCategory, TicketStatus } from '@/types';

const CAT_ICON: Record<JobCategory, typeof Monitor> = {
  Computer: Monitor, Hardware: Printer, Accessary: Mouse, Software: Laptop, Network: Wifi, 'Cross Dept.': Users, Other: HelpCircle,
};

interface Row extends MyTicket { status: TicketStatus | null; workStatus: string | null; surveyToken: string | null; hasSurvey: boolean }

const STAMP: Partial<Record<TicketStatus, { text: string; color: string }>> = {
  DONE: { text: 'เสร็จสิ้น', color: 'text-[var(--go)]' },
  REJECTED: { text: 'ไม่อนุมัติ', color: 'text-[var(--stop)]' },
  CANCELLED: { text: 'ยกเลิก', color: 'text-[var(--ink-3)]' },
};

function waitingNote(code: string | null) {
  const m = code ? WORK_STATUS_FALLBACK.find((w) => w.code === code) : null;
  return m && (m.category === 'PROCUREMENT' || m.category === 'WAITING') ? m.name_th : null;
}

/** รางความคืบหน้า 5 จุด (ขั้นตอนจริงตามลำดับ) */
function Track({ status }: { status: TicketStatus | null }) {
  const pos = status ? PUBLIC_STEP_OF[status] : 0;
  const stopped = status === 'REJECTED' || status === 'CANCELLED';
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label="ความคืบหน้า">
      {PUBLIC_STEPS.map((s, i) => {
        const done = !stopped && i < pos; const now = !stopped && i === pos;
        return (
          <li key={s} className="min-w-0" aria-current={now ? 'step' : undefined}>
            <span className={clsx('block h-1.5 rounded-full', done ? 'bg-[var(--cobalt)]' : now ? 'bg-[var(--signal)]' : 'bg-[var(--rule)]')} />
            <span className={clsx('mt-1.5 hidden truncate text-[11.5px] sm:block', now ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]')}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** หน้าแรกผู้แจ้ง — ดีไซน์ทดลอง "ป้ายซ่อม" */
export default function PreviewPortal() {
  const svc = useServices();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    const saved = readMyTickets().slice(0, 6);
    if (!saved.length) { setRows([]); return; }
    if (!svc) return;
    let alive = true;
    (async () => {
      const out = await Promise.all(saved.map(async (t): Promise<Row> => {
        const blank = { ...t, status: null, workStatus: null, surveyToken: null, hasSurvey: false };
        if (!t.track_token) return blank;
        try {
          const v = await svc.actions.getPublic('track', t.track_token);
          return { ...t, status: v?.ticket.status ?? null, workStatus: v?.service?.work_status ?? null, surveyToken: v?.ticket.survey_token ?? null, hasSurvey: !!v?.survey };
        } catch { return blank; }
      }));
      if (alive) setRows(out);
    })();
    return () => { alive = false; };
  }, [svc]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-[var(--rule)] bg-[var(--paper)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <Brand />
          <div className="flex items-center gap-2">
            <Link href="/login" className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-[var(--ink-2)] hover:bg-[var(--cobalt-pale)] hover:text-[var(--ink)]">
              <LogIn className="size-4" aria-hidden />เจ้าหน้าที่ IT
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-12 sm:px-8">
        <PreviewBar back="/" backLabel="หน้าแรกเดิม" />

        <h1 className="disp max-w-3xl text-[34px] leading-[1.15] font-bold sm:text-[46px]">อะไรใช้งานไม่ได้<br />แขวนป้ายบอกทีม ICT</h1>
        <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[var(--ink-2)]">
          เลือกป้ายที่ตรงกับปัญหาที่สุด แล้วกรอกรายละเอียดอีกหนึ่งหน้า ไม่ต้องล็อกอิน หัวหน้างานอนุมัติแล้วทีม ICT จะตอบกลับภายใน 1 วันทำการ
        </p>

        {/* ราวแขวนป้าย = ทางเข้าแจ้งงาน */}
        <nav aria-label="เลือกประเภทปัญหาเพื่อแจ้งงาน" className="rail mt-8">
          <ul className="grid grid-cols-2 gap-x-3 gap-y-8 pt-4 sm:grid-cols-4 lg:grid-cols-7">
            {REQUEST_CATEGORIES.map((c) => {
              const Icon = CAT_ICON[c.value];
              const other = c.value === 'Other';
              return (
                <li key={c.value} className="hang">
                  <Link href="/request" className={clsx('tag flex h-full flex-col items-center gap-1.5 text-center shadow-[0_2px_0_var(--rule)]', other && 'outline-2 outline-offset-[-6px] outline-dashed outline-[var(--rule)]')}>
                    <Icon className="mt-1 size-7 text-[var(--cobalt)]" strokeWidth={1.75} aria-hidden />
                    <span className="disp text-[15px] leading-tight font-semibold">{c.title}</span>
                    <span className="text-xs leading-snug text-[var(--ink-3)]">{c.hint}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-12 grid gap-8 lg:grid-cols-[1.7fr_1fr]">
          <section aria-labelledby="mine-h">
            <h2 id="mine-h" className="disp text-xl font-semibold">ป้ายที่แขวนจากเครื่องนี้</h2>
            <p className="mt-0.5 text-[13px] text-[var(--ink-3)]">เบราว์เซอร์นี้จำงานที่แจ้งไว้ให้ ถ้าแจ้งจากเครื่องอื่น ใช้ช่องค้นหาด้านขวา</p>
            <div className="mt-4 grid gap-3">
              {rows === null ? <div className="tag h-28 animate-pulse" /> : rows.length === 0 ? (
                <div className="tag py-6 pr-5 text-[var(--ink-2)]">ยังไม่มีงานจากเครื่องนี้ เลือกป้ายด้านบนเพื่อแจ้งงานแรก</div>
              ) : rows.map((t) => {
                const stamp = t.status ? STAMP[t.status] : undefined;
                const ws = waitingNote(t.workStatus);
                const canRate = t.status === 'DONE' && !t.hasSurvey && t.surveyToken;
                return (
                  <article key={t.ticket_no} className="tag grid gap-3 py-4 pr-5">
                    <div className="flex items-start gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="disp text-[13px] font-semibold text-[var(--cobalt)]">{t.ticket_no}</p>
                        <h3 className="mt-0.5 line-clamp-2 text-[15px] font-medium">{t.issue_detail}</h3>
                      </div>
                      {stamp && <span className={clsx('stamp mt-1', stamp.color)}>{stamp.text}</span>}
                    </div>
                    <Track status={t.status} />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
                      <span className="flex-1 text-[var(--ink-2)]">
                        {t.status ? PUBLIC_STATUS_NOW[t.status] : 'ยังโหลดสถานะไม่ได้'}
                        {ws && <span className="ml-1.5 rounded bg-[var(--signal-pale)] px-1.5 py-0.5 font-medium text-[var(--signal-ink)]">{ws}</span>}
                      </span>
                      <span className="text-[var(--ink-3)]">แจ้งเมื่อ {fmtShortDate(t.request_date)}</span>
                      {canRate && <Link href={`/survey/${t.surveyToken}`} className="rounded-md bg-[var(--signal)] px-3 py-1.5 font-semibold text-[#3d2e00]">ให้คะแนนงานนี้</Link>}
                      {t.track_token && <Link href={`/track/${t.track_token}`} className="font-semibold text-[var(--cobalt)] underline-offset-2 hover:underline">ดูรายละเอียด</Link>}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="track-h" className="h-fit border-t-4 border-[var(--ink)] bg-[var(--paper)] p-5">
            <h2 id="track-h" className="disp text-xl font-semibold">ค้นหางานด้วยเลขที่งาน</h2>
            <p className="mt-0.5 mb-4 text-[13px] text-[var(--ink-2)]">ใช้เลขที่งานจากอีเมลยืนยัน คู่กับอีเมลที่ใช้ตอนแจ้ง</p>
            <TrackLookup />
          </section>
        </div>
      </main>
    </div>
  );
}

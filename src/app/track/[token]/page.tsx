'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import clsx from 'clsx';
import { Phone, ShieldAlert } from 'lucide-react';
import { PublicShell } from '@/components/layout/PublicShell';
import { Button } from '@/components/ui/Button';
import { Card, KV } from '@/components/ui/Card';
import { PageLoading } from '@/components/ui/Spinner';
import { Attachments } from '@/components/tickets/Attachments';
import {
  ICT_CONTACT, LOG_STATUS_TH, PUBLIC_STATUS_LABEL, PUBLIC_STATUS_NOW, PUBLIC_STEPS, PUBLIC_STEP_OF, STEP_LABEL, WORK_STATUS_FALLBACK,
  WS_CATEGORY_ORDER, WS_CATEGORY_TH,
} from '@/lib/constants';
import { isWellFormedToken } from '@/lib/utils/token';
import { fmtDate, fmtDateTime, fmtShortDate } from '@/lib/utils/format';
import { isBounced, latestStepLog } from '@/lib/workflow/machine';
import { useServices } from '@/hooks';
import type { PublicTicketView } from '@/lib/services/repository';
import type { Ticket, TicketLog, TicketStatus } from '@/types';

type WsView = { code: string; name_th: string; icon: string; color: string; category: string };
const hex = (c?: string) => (/^#[0-9a-f]{6}$/i.test(c || '') ? (c as string) : '#2b6cb0');

/** สถานะงานล่าสุด: ใช้ชื่อ/สีจาก work_status_master (migration 009) ก่อน ถ้าไม่มีค่อยใช้รายการสำรองในโค้ด */
function wsView(sv: PublicTicketView['service']): WsView | null {
  if (!sv?.work_status) return null;
  const fb = WORK_STATUS_FALLBACK.find((w) => w.code === sv.work_status);
  const db = sv.work_status_info ?? {};
  return {
    code: sv.work_status,
    name_th: db.name_th || fb?.name_th || sv.work_status,
    icon: db.icon || fb?.icon || '',
    color: hex(db.color || fb?.color),
    category: db.category || fb?.category || '',
  };
}

/**
 * หน้าติดตามสถานะสำหรับผู้แจ้ง (ไม่ต้องล็อกอิน, ใช้ Secure Token)
 * ใช้คำที่ผู้แจ้งเข้าใจ — ไม่มีศัพท์ ICO / ITL / ITM และยุบขั้นอนุมัติภายในของ ICT เป็นขั้นเดียว
 * บันทึกภายใน/คอมเมนต์ทีม/ค่าใช้จ่าย ถูกกรองตั้งแต่ฝั่งข้อมูล (get_public_ticket)
 */
export default function TrackPage() {
  const { token } = useParams<{ token: string }>();
  const svc = useServices();
  const [t, setT] = useState<Ticket | null>(null);
  const [logs, setLogs] = useState<TicketLog[]>([]);
  const [sv, setSv] = useState<PublicTicketView['service']>(null);
  const [survey, setSurvey] = useState<PublicTicketView['survey']>(null);
  const [phase, setPhase] = useState<'loading' | 'invalid' | 'ok'>('loading');

  useEffect(() => {
    if (!svc) return;
    if (!isWellFormedToken(token)) { setPhase('invalid'); return; }
    (async () => {
      const view = await svc.actions.getPublic('track', token);
      if (!view) { setPhase('invalid'); return; }
      setT(view.ticket); setLogs(view.logs); setSv(view.service); setSurvey(view.survey); setPhase('ok');
    })().catch(() => setPhase('invalid'));
  }, [svc, token]);

  if (phase === 'loading') return <PublicShell><PageLoading /></PublicShell>;
  if (phase === 'invalid' || !t) return (
    <PublicShell>
      <div className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center" data-testid="track-invalid">
        <span className="flex size-16 items-center justify-center rounded-full bg-[var(--err-bg)] text-err"><ShieldAlert className="size-8" /></span>
        <h1 className="mt-4 text-xl font-semibold">ลิงก์ไม่ถูกต้องหรือหมดอายุ</h1>
        <Link href="/" className="mt-5"><Button variant="secondary">กลับหน้าแรก</Button></Link>
      </div>
    </PublicShell>
  );

  const bounced = isBounced(t, latestStepLog(logs));
  const voided = t.status === 'REJECTED' || t.status === 'CANCELLED';
  const ws = wsView(sv);
  const waiting = ws && (ws.category === 'PROCUREMENT' || ws.category === 'WAITING') ? ws.name_th : null;
  const now = PUBLIC_STATUS_NOW[t.status] + (waiting && !voided && t.status !== 'DONE' ? ` · ${waiting}` : '');

  return (
    <PublicShell>
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-8 sm:px-6">
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="num text-[13px] text-sub">{t.ticket_no} · แจ้ง {fmtShortDate(t.request_date)}</p>
              <h1 className="mt-0.5 text-xl leading-snug font-bold" data-testid="track-ticket-no">{t.issue_detail}</h1>
            </div>
            <span className={clsx('shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold',
              voided ? 'bg-[var(--err-bg)] text-[var(--err-fg)]' : t.status === 'DONE' ? 'bg-[var(--ok-bg)] text-[var(--ok-fg)]' : 'bg-brand-pale text-brand-d')}>
              {PUBLIC_STATUS_LABEL[t.status]}
            </span>
          </div>
          <p className={clsx('mt-3 rounded-xl px-3.5 py-3 text-sm', voided ? 'bg-[var(--err-bg)] text-[var(--err-fg)]' : 'bg-brand-pale text-ink')}>
            <b>ตอนนี้: </b>{now}
          </p>
          {bounced && !voided && (
            <p className="mt-2 rounded-xl bg-[var(--warn-bg)] px-3.5 py-3 text-sm text-[var(--warn-fg)]">
              งานนี้ถูกส่งกลับให้ทีม ICT แก้ไขเพิ่มเติม จึงใช้เวลานานกว่าปกติเล็กน้อย
            </p>
          )}
        </Card>

        {ws && !voided && <WorkStatusCard ws={ws} note={sv?.work_status_note} at={sv?.work_status_at} />}

        {!voided && <Card className="p-5"><PublicProgress status={t.status} ticket={t} /></Card>}

        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-sub">รายละเอียดที่แจ้ง</h2>
          <KV k="ผู้แจ้ง" v={t.requester_name} /><KV k="แผนก" v={t.department} /><KV k="สถานที่" v={t.location} />
          <KV k="วันที่ต้องการ" v={fmtDate(t.required_date)} />
          {t.job_category && <KV k="หัวข้อที่แจ้ง" v={t.job_category} />}
          {sv?.staff_name && <KV k="เจ้าหน้าที่ผู้ดูแล" v={sv.staff_name} />}
          {t.closed_at && <KV k="ปิดงานเมื่อ" v={fmtDate(t.closed_at)} />}
          <p className="mt-3 rounded-lg bg-surface-2 p-3 text-sm whitespace-pre-wrap">{t.issue_detail}</p>
          <div className="mt-3"><Attachments images={t.issue_img_url} docs={t.attachment_url} /></div>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-sub">ประวัติการดำเนินการ</h2>
          {logs.length === 0 ? <p className="text-sm text-mute">ยังไม่มีการดำเนินการ</p> : (
            <ol className="space-y-3 border-l-2 border-line pl-4">
              {logs.map((l) => (
                <li key={l.id} className="relative">
                  <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-brand" />
                  <p className="text-sm font-medium">{STEP_LABEL[l.step_name ?? ''] ?? l.step_name} · {LOG_STATUS_TH[l.status ?? ''] ?? l.status}</p>
                  <p className="text-xs text-sub">โดย {l.action_by} · {fmtDateTime(l.created_at)}</p>
                  {l.comment && l.step_name !== 'WORK_STATUS' && <p className="mt-1 rounded-lg bg-surface-2 p-2 text-sm">{l.comment}</p>}
                </li>
              ))}
            </ol>
          )}
        </Card>

        {t.status === 'DONE' && t.survey_token && t.survey_score == null && !survey && (
          <Card className="flex flex-wrap items-center gap-3 p-5">
            <p className="min-w-[200px] flex-1 text-sm"><b>งานนี้เสร็จแล้ว</b> ช่วยประเมินความพึงพอใจ 5 ข้อ ใช้เวลาไม่ถึง 1 นาที</p>
            <Link href={`/survey/${t.survey_token}`}><Button size="lg">ประเมินเลย</Button></Link>
          </Card>
        )}

        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl bg-surface-2 px-4 py-3 text-center text-sm text-sub" data-testid="ict-contact">
          <span>มีข้อสงสัย ติดต่อ{ICT_CONTACT.label}</span>
          <a href={`tel:${ICT_CONTACT.phoneExt}`} className="inline-flex items-center gap-1 rounded-full bg-brand-pale px-3 py-1 font-semibold text-brand-d hover:bg-brand-line/60">
            <Phone className="size-3.5" aria-hidden />โทร <span className="num">{ICT_CONTACT.phoneExt}</span>
          </a>
          <span>แจ้งเลขที่งาน <b className="num text-ink">{t.ticket_no}</b></span>
        </div>
      </div>
    </PublicShell>
  );
}

/** ความคืบหน้า 5 ขั้นในภาษาที่ผู้แจ้งเข้าใจ */
function PublicProgress({ status, ticket }: { status: TicketStatus; ticket: Ticket }) {
  const pos = PUBLIC_STEP_OF[status];
  const dates: (string | null)[] = [ticket.request_date, ticket.mgr_approved_at, null, ticket.itm_approved_at, ticket.closed_at];
  return (
    <ol aria-label="ความคืบหน้าของงาน">
      {PUBLIC_STEPS.map((label, i) => {
        const done = i < pos, cur = i === pos;
        return (
          <li key={label} className="flex gap-3.5">
            <span className="flex flex-col items-center">
              <span className={clsx('size-[22px] shrink-0 rounded-full border-[3px]',
                done ? 'border-brand bg-brand' : cur ? 'border-brand bg-surface' : 'border-line bg-surface')} />
              {i < PUBLIC_STEPS.length - 1 && <span className={clsx('w-0.5 flex-1', done ? 'bg-brand' : 'bg-line')} />}
            </span>
            <span className="flex flex-col pb-5">
              <span className={clsx('text-[15px]', cur ? 'font-bold text-ink' : 'font-medium text-ink')}>{label}</span>
              <span className="text-xs text-sub">
                {done ? (dates[i] ? `เรียบร้อย · ${fmtShortDate(dates[i])}` : 'เรียบร้อย') : cur ? 'กำลังดำเนินการ' : 'ยังไม่ถึงขั้นนี้'}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** สถานะงานล่าสุด ตามที่เจ้าหน้าที่เลือก (เช่น รออนุมัติ PR) พร้อมข้อความประกอบ และหมวดของสถานะ */
function WorkStatusCard({ ws, note, at }: { ws: WsView; note?: string | null; at?: string | null }) {
  const cur = WS_CATEGORY_ORDER.findIndex((c) => c === ws.category);
  return (
    <Card className="p-5" data-testid="track-work-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-sub">สถานะงานล่าสุด</h2>
        {at && <span className="text-xs text-mute">อัปเดต {fmtDateTime(at)}</span>}
      </div>
      <p className="mt-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-[15px] font-bold"
          style={{ background: ws.color + '14', color: ws.color, borderColor: ws.color + '40' }}>
          {ws.icon && <span aria-hidden>{ws.icon}</span>}{ws.name_th}
        </span>
      </p>
      {note && <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap text-ink">{note}</p>}
      {cur >= 0 && (
        <ol className="mt-4 flex gap-1.5" aria-label={`หมวดสถานะ: ${WS_CATEGORY_TH[ws.category] ?? ''}`}>
          {WS_CATEGORY_ORDER.map((c, i) => (
            <li key={c} className="min-w-0 flex-1 text-center" aria-current={i === cur ? 'step' : undefined}>
              <div className="h-1.5 rounded-full" style={{ background: i === cur ? ws.color : i < cur ? ws.color + '66' : 'var(--line)' }} />
              <div className={clsx('mt-1.5 text-[11px]', i === cur ? 'font-bold text-ink' : 'text-mute')}>{WS_CATEGORY_TH[c]}</div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import {
  CheckCircle2, Copy, HelpCircle, Laptop, Mail, Monitor, Mouse, Paperclip, Printer, Send, Users, Wifi, X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Textarea } from '@/components/ui/Field';
import { ALLOWED_UPLOAD_EXT, DEPARTMENTS, REQUEST_CATEGORIES } from '@/lib/constants';
import { REQUEST_LABELS, validateFile, validateRequest, type RequestField } from '@/lib/validation';
import { useServices, useToast } from '@/hooks';
import type { AutomationReceipt, JobCategory, NewTicketInput, Ticket } from '@/types';

/**
 * ฟอร์มแจ้งปัญหาแบบหน้าเดียว พอดีหนึ่งจอบนคอมพิวเตอร์ (ไม่ต้องเลื่อน) — ใช้ที่หน้าแรก "/" และ "/request"
 * ช่องฟอร์ม การตรวจ (validateRequest/validateFile) และการบันทึก (svc.actions.submitRequest) ใช้ของเดิมทั้งหมด
 * ไม่จำงานไว้ในเบราว์เซอร์ — ผู้แจ้งดูสถานะได้ด้วยเลขที่งาน + อีเมลเท่านั้น
 */

export const EMPTY: NewTicketInput = {
  job_category: null, requester_name: '', department: '', location: '', required_date: '', asset_id: '',
  issue_detail: '', requester_email: '', manager_email: '',
};

export const CAT_ICON: Record<JobCategory, typeof Monitor> = {
  Computer: Monitor, Hardware: Printer, Accessary: Mouse, Software: Laptop,
  Network: Wifi, 'Cross Dept.': Users, Other: HelpCircle,
};
/** ชื่อสั้นบนปุ่มหัวข้อ (ชื่อเต็ม + ตัวอย่างอาการแสดงใต้แถวปุ่มเมื่อเลือก) */
export const CAT_SHORT: Record<JobCategory, string> = {
  Computer: 'คอมพิวเตอร์', Hardware: 'ปริ้นเตอร์', Accessary: 'อุปกรณ์เสริม', Software: 'โปรแกรม/ERP',
  Network: 'เน็ต/Wi-Fi', 'Cross Dept.': 'งานข้ามแผนก', Other: 'อื่นๆ',
};
/** หัวข้อที่ผู้แจ้งเลือกได้ — ไม่มี "งานข้ามแผนก" (ICO ยังจัดเป็นประเภทนี้ได้ในหน้าเจ้าหน้าที่) */
export const FORM_CATEGORIES = REQUEST_CATEGORIES.filter((c) => c.value !== 'Cross Dept.');

export const isoDate = (add = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + add);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const MAX_FILES = 10;

export type Done = { ticket: Ticket; receipt: AutomationReceipt | null };

/** หัวข้อของแต่ละส่วน มีเลขลำดับเพราะเป็นขั้นตอนกรอกจริง 1 → 2 → 3 */
function Step({ n, children, done }: { n: number; children: React.ReactNode; done?: boolean }) {
  return (
    <legend className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink">
      <span className={clsx('num flex size-6 items-center justify-center rounded-full text-xs font-bold transition',
        done ? 'bg-[var(--ok-bg)] text-[var(--ok-fg)]' : 'bg-brand-pale text-brand-d')}>{done ? '✓' : n}</span>
      {children}
    </legend>
  );
}

/**
 * ตรรกะฟอร์มแจ้งปัญหา (state + ตรวจข้อมูล + ส่ง) — ใช้ร่วมกันทั้งหน้าคอม (RequestForm) และมือถือ (MobileRequestForm)
 * แก้กติกาที่นี่ที่เดียว มีผลทั้ง 2 หน้า
 */
export function useRequestForm() {
  const svc = useServices();
  const toast = useToast();
  const [f, setF] = useState<NewTicketInput>(EMPTY);
  const [errs, setErrs] = useState<Partial<Record<RequestField, string>>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  const set = <K extends keyof NewTicketInput>(k: K, v: NewTicketInput[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (errs[k as RequestField]) setErrs((e) => ({ ...e, [k]: undefined }));
  };

  const required = Object.keys(REQUEST_LABELS) as (keyof typeof REQUEST_LABELS)[];
  const filled = useMemo(() => required.filter((k) => String(f[k] ?? '').trim()).length, [f, required]);
  const s2done = !!(f.issue_detail.trim() && f.location.trim() && f.required_date);
  const s3done = !!(f.requester_name.trim() && f.department && f.requester_email.trim() && f.manager_email.trim());
  const cat = REQUEST_CATEGORIES.find((c) => c.value === f.job_category);

  function pickFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      const e = validateFile(file);
      if (e) { toast.error(e); continue; }
      if (next.length >= MAX_FILES) { toast.error(`แนบได้ไม่เกิน ${MAX_FILES} ไฟล์`); break; }
      if (!next.some((x) => x.name === file.name && x.size === file.size)) next.push(file);
    }
    setFiles(next);
  }

  /** onInvalid: หน้าที่เรียกจัดการเองว่าจะพาไปช่องที่ผิดอย่างไร (มือถือ = ย้อนไปขั้นที่มีช่องผิด) */
  async function submit(e?: React.FormEvent, onInvalid?: (keys: RequestField[]) => void) {
    e?.preventDefault();
    if (!svc) return;
    const v = validateRequest(f);
    setErrs(v);
    const keys = Object.keys(v) as RequestField[];
    if (keys.length) {
      toast.error(`ยังกรอกไม่ครบ ${keys.length} ช่อง`);
      if (onInvalid) onInvalid(keys);
      else {
        const first = keys[0] === 'job_category' ? 'cat-group' : keys[0];
        setTimeout(() => document.getElementById(first)?.focus(), 0);
      }
      return;
    }
    try {
      const images = files.filter((x) => x.type.startsWith('image/'));
      const docs = files.filter((x) => !x.type.startsWith('image/'));
      setBusy(files.length ? 'กำลังอัปโหลดไฟล์…' : 'กำลังส่งเรื่อง…');
      const r = await svc.actions.submitRequest(f, { images, docs });
      setDone({ ticket: r.ticket, receipt: r.receipt });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ส่งเรื่องไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setBusy(null);
    }
  }

  /** แจ้งเรื่องใหม่: เก็บชื่อ แผนก และอีเมลไว้ ไม่ต้องพิมพ์ซ้ำ */
  function startNew() {
    setDone(null);
    setF({ ...EMPTY, requester_name: f.requester_name, department: f.department, requester_email: f.requester_email, manager_email: f.manager_email });
    setFiles([]); setErrs({});
  }

  return { svc, f, set, errs, setErrs, files, setFiles, busy, done, filled, required, s2done, s3done, cat, pickFiles, submit, startNew };
}

export function RequestForm() {
  const fileRef = useRef<HTMLInputElement>(null);
  const { svc, f, set, errs, files, setFiles, busy, done, filled, required, s2done, s3done, cat, pickFiles, submit, startNew } = useRequestForm();

  if (done) {
    return (
      <RequestSuccess
        done={done}
        mock={svc?.source === 'mock'}
        manual={svc?.source !== 'mock' && svc?.automation.mode === 'mock'}
        onNew={startNew}
      />
    );
  }

  return (
    <form onSubmit={(e) => submit(e)} noValidate className="flex flex-col gap-3.5 [&_input:not([type=file])]:h-10! [&_select]:h-10!" data-testid="request-form">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h1 className="text-xl font-bold text-ink">แจ้งปัญหาการใช้งาน IT</h1>
        <p className="text-[13px] text-sub">ไม่ต้องเข้าสู่ระบบ กรอก 3 ส่วนแล้วกดส่ง</p>
      </div>

      {/* ───── 1. เรื่องที่แจ้ง ───── */}
      <fieldset className="min-w-0">
        <Step n={1} done={!!f.job_category}>
          เลือกเรื่องที่แจ้ง <span className="text-err" aria-hidden>*</span>
          <span className={clsx('ml-1 truncate text-[13px] font-normal', errs.job_category ? 'text-err' : 'text-sub')} role={errs.job_category ? 'alert' : undefined}>
            {errs.job_category ? 'เลือก 1 หัวข้อ' : cat ? cat.hint : 'ไม่แน่ใจ เลือก "อื่นๆ" ได้'}
          </span>
        </Step>
        <div id="cat-group" tabIndex={-1} role="group" aria-label="เรื่องที่แจ้ง" className="grid grid-cols-2 gap-2 outline-none sm:grid-cols-3 lg:grid-cols-6">
          {FORM_CATEGORIES.map((c) => {
            const Icon = CAT_ICON[c.value];
            const on = f.job_category === c.value;
            return (
              <button key={c.value} type="button" aria-pressed={on} title={`${c.title}: ${c.hint}`} data-testid={`cat-${c.value}`} onClick={() => set('job_category', c.value)}
                className={clsx('flex h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] px-2 transition',
                  on ? 'border-brand bg-brand-pale' : errs.job_category ? 'border-err/50 bg-surface' : 'border-line bg-surface hover:border-brand-line hover:bg-surface-2')}>
                <Icon className={clsx('size-4 shrink-0', on ? 'text-brand' : 'text-brand-d/80')} aria-hidden />
                <span className={clsx('text-[13px] whitespace-nowrap', on ? 'font-semibold text-brand-d' : 'font-medium text-ink')}>{CAT_SHORT[c.value]}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* ───── 2. อาการและสถานที่ ───── */}
      <fieldset className="grid min-w-0 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
        <Step n={2} done={s2done}>เล่าอาการและบอกสถานที่</Step>
        <div className="sm:col-span-2 lg:row-span-2">
          <Field label="อาการปัญหา / ความต้องการ" required error={errs.issue_detail} htmlFor="issue_detail" className="h-full">
            <div className="relative flex-1">
              <Textarea id="issue_detail" value={f.issue_detail} maxLength={500} rows={3} onChange={(e) => set('issue_detail', e.target.value)} invalid={!!errs.issue_detail}
                className="h-full min-h-[84px] resize-none" placeholder="เช่น เครื่องพิมพ์ฉลากไลน์ 3 กดพิมพ์แล้วไม่ออกงาน ไฟสีส้มกะพริบ" />
              <span className="num absolute right-3 bottom-2 text-xs text-mute">{f.issue_detail.length}/500</span>
            </div>
          </Field>
        </div>
        <Field label="สถานที่ดำเนินการ" required error={errs.location} htmlFor="location">
          <Input id="location" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="เช่น อาคาร A ชั้น 2" invalid={!!errs.location} maxLength={160} />
        </Field>
        <Field label={<>รหัสทรัพย์สิน <span className="text-xs font-normal text-mute">(ถ้ามี)</span></>} htmlFor="asset_id" error={errs.asset_id}>
          <Input id="asset_id" value={f.asset_id ?? ''} onChange={(e) => set('asset_id', e.target.value)} placeholder="เช่น CP-HR-012" maxLength={60} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="วันที่ต้องการ" required error={errs.required_date} htmlFor="required_date">
            <Input id="required_date" type="date" min={isoDate()} value={f.required_date} onChange={(e) => set('required_date', e.target.value)} invalid={!!errs.required_date} />
          </Field>
        </div>
      </fieldset>

      {/* ───── 3. ผู้แจ้งและผู้อนุมัติ ───── */}
      <fieldset className="grid min-w-0 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
        <Step n={3} done={s3done}>ผู้แจ้งและหัวหน้างานผู้อนุมัติ</Step>
        <Field label="ชื่อ-นามสกุล" required error={errs.requester_name} htmlFor="requester_name">
          <Input id="requester_name" value={f.requester_name} onChange={(e) => set('requester_name', e.target.value)} placeholder="เช่น มาลี สุขใจ" invalid={!!errs.requester_name} maxLength={120} autoComplete="name" />
        </Field>
        <Field label="ฝ่าย / แผนก" required error={errs.department} htmlFor="department">
          <Select id="department" value={f.department} onChange={(e) => set('department', e.target.value)} invalid={!!errs.department}>
            <option value="">เลือกแผนก</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
        </Field>
        <Field label="อีเมลของคุณ" required error={errs.requester_email} htmlFor="requester_email">
          <Input id="requester_email" type="email" inputMode="email" value={f.requester_email} onChange={(e) => set('requester_email', e.target.value)} placeholder="ใช้รับเลขที่งาน" invalid={!!errs.requester_email} autoComplete="email" />
        </Field>
        <Field label="อีเมลหัวหน้างาน" required error={errs.manager_email} htmlFor="manager_email">
          <Input id="manager_email" type="email" inputMode="email" value={f.manager_email} onChange={(e) => set('manager_email', e.target.value)} placeholder="ได้รับลิงก์อนุมัติ" invalid={!!errs.manager_email} />
        </Field>
      </fieldset>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-3.5">
        <input ref={fileRef} type="file" multiple hidden accept={ALLOWED_UPLOAD_EXT.map((x) => '.' + x).join(',')} onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} data-testid="file-attach" />
        {files.length === 0 ? (
          <button type="button" onClick={() => fileRef.current?.click()}
            className="flex h-10 items-center gap-2 rounded-xl border-[1.5px] border-dashed border-line-strong px-3.5 text-sm font-medium text-brand-d transition hover:border-brand hover:bg-brand-pale">
            <Paperclip className="size-4" aria-hidden />แนบรูป/ไฟล์ <span className="text-xs font-normal text-mute">(ถ้ามี)</span>
          </button>
        ) : (
          <div className="flex h-10 max-w-[240px] items-center gap-1.5 rounded-xl border border-line bg-surface-2 pr-1 pl-2.5">
            <Paperclip className="size-4 shrink-0 text-brand" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm" title={files.map((x) => x.name).join(', ')}>
              {files.length === 1 ? files[0].name : `แนบ ${files.length} ไฟล์`}
            </span>
            <button type="button" onClick={() => fileRef.current?.click()} className="rounded-lg px-2 py-1 text-xs font-medium text-brand-d hover:bg-brand-pale">เพิ่ม</button>
            <button type="button" onClick={() => setFiles([])} aria-label="ล้างไฟล์แนบ" className="rounded-lg p-1 text-mute hover:bg-surface-3 hover:text-err"><X className="size-4" /></button>
          </div>
        )}
        <div className="min-w-[180px] flex-1" aria-live="polite">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-sub">{filled === required.length ? 'ครบแล้ว กดส่งได้เลย' : 'กรอกช่องที่จำเป็นแล้ว'}</span>
            <span className="num font-semibold text-ink">{filled}/{required.length}</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className={clsx('h-full rounded-full transition-all', filled === required.length ? 'bg-ok' : 'bg-brand')} style={{ width: `${(filled / required.length) * 100}%` }} />
          </div>
        </div>
        <Button type="submit" size="lg" loading={!!busy} disabled={!svc} data-testid="submit-request" className="min-w-[190px]">
          <Send className="size-4" aria-hidden />{busy ?? 'ส่งเรื่องให้ ICT'}
        </Button>
      </div>
    </form>
  );
}

export function RequestSuccess({ done, onNew, mock, manual }: { done: Done; onNew: () => void; mock: boolean; manual: boolean }) {
  const toast = useToast();
  const { ticket, receipt } = done;
  // ลิงก์อนุมัติของหัวหน้า: สร้างจาก token ของงานนี้ (ได้เสมอ) — สำรองด้วยลิงก์ในข้อความแจ้งเตือน
  const approve = (ticket.approve_token && typeof window !== 'undefined' ? `${window.location.origin}/approve/${ticket.approve_token}` : '')
    || receipt?.messages.find((m) => m.kind === 'APPROVAL_EMAIL')?.links?.[0]?.href;
  const copyApprove = () => approve && navigator.clipboard?.writeText(approve).then(() => toast.success('คัดลอกลิงก์แล้ว — วางส่งให้หัวหน้าทาง LINE ได้เลย')).catch(() => toast.info(approve));
  return (
    <div role="status" className="flex flex-col items-center py-4 text-center" data-testid="request-success">
      <span className="flex size-14 items-center justify-center rounded-full bg-[var(--ok-bg)] text-ok"><CheckCircle2 className="size-7" aria-hidden /></span>
      <h1 className="mt-3 text-2xl font-bold">ส่งเรื่องเรียบร้อยแล้ว</h1>
      <p className="mt-1 text-sm text-sub">เก็บเลขที่งานนี้ไว้ ใช้คู่กับอีเมลของคุณเพื่อเช็กสถานะ</p>
      <div data-testid="success-ticket-no" className="num mt-3 rounded-2xl bg-brand-pale px-8 py-3 text-3xl font-bold tracking-wide text-brand-d">{ticket.ticket_no}</div>
      <button type="button" onClick={() => navigator.clipboard?.writeText(ticket.ticket_no).then(() => toast.success('คัดลอกแล้ว: ' + ticket.ticket_no))}
        className="mt-1 inline-flex h-10 items-center gap-1.5 text-sm text-sub hover:text-brand"><Copy className="size-4" aria-hidden />คัดลอกเลขที่งาน</button>

      <ul className="mt-3 w-full max-w-lg space-y-1.5 rounded-2xl bg-surface-2 p-4 text-left text-sm">
        <li><b>ขั้นถัดไป:</b> หัวหน้างาน ({ticket.manager_email}) กดอนุมัติจากลิงก์ในอีเมล</li>
        <li>ส่งเลขที่งานและลิงก์ติดตามไปที่ {ticket.requester_email} แล้ว</li>
      </ul>

      {approve && (
        <div className={`mt-3 w-full max-w-lg rounded-2xl p-4 text-left text-sm ${manual ? 'bg-[var(--warn-bg)] text-[var(--warn-fg)]' : 'border border-brand-line bg-brand-pale text-ink'}`} data-testid="manual-approve">
          <p className="font-semibold">{manual ? 'ระบบยังไม่ส่งอีเมลอัตโนมัติ — ส่งลิงก์นี้ให้หัวหน้างาน' : 'หัวหน้าไม่สะดวกเปิดอีเมล?'}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-sub">
            คัดลอกลิงก์ด้านล่าง แล้ว<b className="text-ink">ส่งให้หัวหน้างานของคุณทาง LINE</b> หรือช่องทางที่สะดวก
            หัวหน้ากดลิงก์แล้วอนุมัติได้ทันทีจากมือถือ ไม่ต้องเข้าสู่ระบบ
          </p>
          <p className="mt-1 text-xs text-mute">ลิงก์นี้ใช้อนุมัติงาน {ticket.ticket_no} เท่านั้น · ส่งให้หัวหน้างานผู้อนุมัติเท่านั้น ไม่ต้องกดเอง</p>
          <div className="mt-2.5 flex items-center gap-2">
            <input readOnly value={approve} aria-label="ลิงก์อนุมัติสำหรับหัวหน้างาน" onFocus={(e) => e.currentTarget.select()} className="num min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs text-ink" />
            <Button size="sm" onClick={copyApprove} data-testid="copy-approve"><Copy className="size-3.5" aria-hidden />คัดลอกลิงก์</Button>
          </div>
        </div>
      )}

      {receipt && !manual && receipt.messages.length > 0 && (
        <div className="mt-3 w-full max-w-lg rounded-2xl bg-surface-2 p-4 text-left text-sm">
          <p className="mb-2 font-medium">การแจ้งเตือน</p>
          <ul className="space-y-1 text-sub">
            {receipt.messages.map((m, i) => <li key={i} className="flex items-center gap-2"><Mail className="size-3.5 text-brand" aria-hidden /><span className="truncate">{m.subject}</span><span className="ml-auto text-xs text-ok">{m.statusLabel}</span></li>)}
          </ul>
        </div>
      )}

      <div className="mt-5 flex w-full max-w-lg flex-wrap justify-center gap-2.5">
        {ticket.track_token && <Link href={`/track/${ticket.track_token}`} className="min-w-[180px] flex-1"><Button block size="lg">ติดตามสถานะงาน</Button></Link>}
        <Button variant="secondary" size="lg" className="min-w-[180px] flex-1" onClick={onNew}>แจ้งเรื่องใหม่</Button>
      </div>
      {mock && approve && (
        <Link href={approve.replace(/^https?:\/\/[^/]+/, '')} className="mt-2"><Button variant="ghost" size="sm" data-testid="open-approve">จำลอง: เปิดลิงก์ของหัวหน้างาน</Button></Link>
      )}
    </div>
  );
}

'use client';

import { useRef, useState } from 'react';
import clsx from 'clsx';
import { Camera, ChevronLeft, ChevronRight, FileText, Paperclip, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Textarea } from '@/components/ui/Field';
import { ALLOWED_UPLOAD_EXT, DEPARTMENTS } from '@/lib/constants';
import { validateRequest, type RequestField } from '@/lib/validation';
import { CAT_ICON, CAT_SHORT, FORM_CATEGORIES, RequestSuccess, isoDate, useRequestForm } from '@/components/request/RequestForm';

/**
 * ฟอร์มแจ้งปัญหาแบบมือถือ — ทีละขั้น 1/3 → 3/3 ปุ่มหลักติดล่างจอ
 * ใช้ตรรกะเดียวกับหน้าคอม (useRequestForm): ช่องเดียวกัน ตรวจเหมือนกัน ส่งผ่าน submitRequest ตัวเดียวกัน
 * ช่องกรอกตัวอักษร 16px — iPhone จะไม่ซูมหน้าเองตอนแตะช่อง
 */
const STEPS: { title: string; fields: RequestField[] }[] = [
  { title: 'เลือกเรื่องที่แจ้ง', fields: ['job_category'] },
  { title: 'อาการและสถานที่', fields: ['issue_detail', 'location', 'asset_id', 'required_date'] },
  { title: 'ผู้แจ้งและหัวหน้างาน', fields: ['requester_name', 'department', 'requester_email', 'manager_email'] },
];
const stepOf = (k: RequestField) => Math.max(0, STEPS.findIndex((s) => s.fields.includes(k)));

export function MobileRequestForm() {
  const { svc, f, set, errs, setErrs, files, setFiles, busy, done, cat, pickFiles, submit, startNew } = useRequestForm();
  const [step, setStep] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const go = (n: number) => {
    setStep(n);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  /** ตรวจเฉพาะช่องของขั้นนี้ก่อนไปขั้นถัดไป */
  const next = () => {
    const all = validateRequest(f);
    const mine = Object.fromEntries(Object.entries(all).filter(([k]) => STEPS[step].fields.includes(k as RequestField)));
    setErrs((e) => ({ ...e, ...Object.fromEntries(STEPS[step].fields.map((k) => [k, undefined])), ...mine }));
    const first = Object.keys(mine)[0];
    if (first) { setTimeout(() => document.getElementById(first === 'job_category' ? 'm-cat' : `m-${first}`)?.focus(), 0); return; }
    go(step + 1);
  };
  const send = () => submit(undefined, (keys) => {
    const s = stepOf(keys[0]);
    go(s);
    setTimeout(() => document.getElementById(keys[0] === 'job_category' ? 'm-cat' : `m-${keys[0]}`)?.focus(), 350);
  });

  if (done) {
    return (
      <div className="px-4 py-6">
        <RequestSuccess done={done} onNew={() => { startNew(); setStep(0); }}
          mock={svc?.source === 'mock'} manual={svc?.source !== 'mock' && svc?.automation.mode === 'mock'} />
      </div>
    );
  }

  const last = step === STEPS.length - 1;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (last) void send(); else next(); }} noValidate data-testid="m-request-form"
      className="flex flex-1 flex-col [&_input:not([type=file])]:h-12! [&_input]:text-base! [&_select]:h-12! [&_select]:text-base! [&_textarea]:text-base!">
      <div ref={top} className="scroll-mt-28 px-4 pt-4">
        <div className="flex items-baseline justify-between">
          <h1 className="text-lg font-bold text-ink">{STEPS[step].title}</h1>
          <span className="num text-sm text-sub">ขั้น {step + 1}/{STEPS.length}</span>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1.5" aria-hidden>
          {STEPS.map((s, i) => <span key={s.title} className={clsx('h-1.5 rounded-full transition', i <= step ? 'bg-brand' : 'bg-surface-3')} />)}
        </div>
      </div>

      <div className="flex-1 px-4 pt-4 pb-28">
        {step === 0 && (
          <div>
            <p className={clsx('mb-3 text-sm', errs.job_category ? 'text-err' : 'text-sub')} role={errs.job_category ? 'alert' : undefined}>
              {errs.job_category ? 'เลือก 1 หัวข้อก่อนไปต่อ' : 'แตะหัวข้อที่ใกล้เคียงที่สุด ไม่แน่ใจเลือก "อื่นๆ"'}
            </p>
            <div id="m-cat" tabIndex={-1} role="group" aria-label="เรื่องที่แจ้ง" className="grid grid-cols-2 gap-2.5 outline-none">
              {FORM_CATEGORIES.map((c) => {
                const Icon = CAT_ICON[c.value];
                const on = f.job_category === c.value;
                return (
                  <button key={c.value} type="button" aria-pressed={on} data-testid={`m-cat-${c.value}`}
                    onClick={() => { set('job_category', c.value); setTimeout(() => go(1), 180); }}
                    className={clsx('flex min-h-[88px] flex-col items-start justify-between rounded-2xl border-[1.5px] p-3.5 text-left transition active:scale-[.98]',
                      on ? 'border-brand bg-brand-pale' : 'border-line bg-surface')}>
                    <Icon className={clsx('size-6', on ? 'text-brand' : 'text-brand-d/80')} aria-hidden />
                    <span>
                      <span className={clsx('block text-[15px] font-semibold', on ? 'text-brand-d' : 'text-ink')}>{CAT_SHORT[c.value]}</span>
                      <span className="line-clamp-1 text-xs text-sub">{c.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="flex flex-col gap-4">
            {cat && (
              <button type="button" onClick={() => go(0)} className="flex items-center gap-2 self-start rounded-full bg-brand-pale px-3 py-1.5 text-sm font-medium text-brand-d">
                {CAT_SHORT[cat.value]}<span className="text-xs font-normal text-sub">เปลี่ยน</span>
              </button>
            )}
            <Field label="อาการปัญหา / ความต้องการ" required error={errs.issue_detail} htmlFor="m-issue_detail">
              <div className="relative">
                <Textarea id="m-issue_detail" value={f.issue_detail} maxLength={500} rows={5} onChange={(e) => set('issue_detail', e.target.value)} invalid={!!errs.issue_detail}
                  className="resize-none pb-7" placeholder="เช่น เครื่องพิมพ์ฉลากไลน์ 3 กดพิมพ์แล้วไม่ออกงาน ไฟสีส้มกะพริบ" />
                <span className="num absolute right-3 bottom-2 text-xs text-mute">{f.issue_detail.length}/500</span>
              </div>
            </Field>
            <Field label="สถานที่ดำเนินการ" required error={errs.location} htmlFor="m-location">
              <Input id="m-location" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="เช่น อาคาร A ชั้น 2" invalid={!!errs.location} maxLength={160} />
            </Field>
            <Field label="วันที่ต้องการ" required error={errs.required_date} htmlFor="m-required_date">
              <Input id="m-required_date" type="date" min={isoDate()} value={f.required_date} onChange={(e) => set('required_date', e.target.value)} invalid={!!errs.required_date} />
            </Field>
            <Field label={<>รหัสทรัพย์สิน <span className="text-xs font-normal text-mute">(ถ้ามี)</span></>} htmlFor="m-asset_id" error={errs.asset_id}>
              <Input id="m-asset_id" value={f.asset_id ?? ''} onChange={(e) => set('asset_id', e.target.value)} placeholder="เช่น CP-HR-012" maxLength={60} autoCapitalize="characters" />
            </Field>

            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink">รูป/ไฟล์ประกอบ <span className="text-xs font-normal text-mute">(ถ้ามี)</span></p>
              <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} data-testid="m-camera" />
              <input ref={fileRef} type="file" multiple hidden accept={ALLOWED_UPLOAD_EXT.map((x) => '.' + x).join(',')} onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} data-testid="m-file" />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => camRef.current?.click()} className="flex h-12 items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-line-strong text-sm font-medium text-brand-d active:bg-brand-pale">
                  <Camera className="size-5" aria-hidden />ถ่ายรูป
                </button>
                <button type="button" onClick={() => fileRef.current?.click()} className="flex h-12 items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-line-strong text-sm font-medium text-brand-d active:bg-brand-pale">
                  <Paperclip className="size-5" aria-hidden />เลือกไฟล์
                </button>
              </div>
              {files.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1.5" data-testid="m-files">
                  {files.map((x, i) => (
                    <li key={x.name + x.size} className="flex items-center gap-2 rounded-xl bg-surface-2 py-2 pr-1 pl-3 text-sm">
                      {x.type.startsWith('image/') ? <Camera className="size-4 shrink-0 text-brand" aria-hidden /> : <FileText className="size-4 shrink-0 text-brand" aria-hidden />}
                      <span className="min-w-0 flex-1 truncate">{x.name}</span>
                      <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`ลบ ${x.name}`} className="grid size-9 place-items-center rounded-lg text-mute active:bg-surface-3">
                        <X className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-4">
            <Field label="ชื่อ-นามสกุล" required error={errs.requester_name} htmlFor="m-requester_name">
              <Input id="m-requester_name" value={f.requester_name} onChange={(e) => set('requester_name', e.target.value)} placeholder="เช่น มาลี สุขใจ" invalid={!!errs.requester_name} maxLength={120} autoComplete="name" />
            </Field>
            <Field label="ฝ่าย / แผนก" required error={errs.department} htmlFor="m-department">
              <Select id="m-department" value={f.department} onChange={(e) => set('department', e.target.value)} invalid={!!errs.department}>
                <option value="">เลือกแผนก</option>
                {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </Field>
            <Field label="อีเมลของคุณ" required error={errs.requester_email} htmlFor="m-requester_email" hint="ใช้รับเลขที่งานและลิงก์ติดตามสถานะ">
              <Input id="m-requester_email" type="email" inputMode="email" autoCapitalize="off" value={f.requester_email} onChange={(e) => set('requester_email', e.target.value)} placeholder="name@nissei.co.th" invalid={!!errs.requester_email} autoComplete="email" />
            </Field>
            <Field label="อีเมลหัวหน้างาน" required error={errs.manager_email} htmlFor="m-manager_email" hint="หัวหน้าจะได้รับลิงก์อนุมัติทางอีเมล">
              <Input id="m-manager_email" type="email" inputMode="email" autoCapitalize="off" value={f.manager_email} onChange={(e) => set('manager_email', e.target.value)} placeholder="หัวหน้า@nissei.co.th" invalid={!!errs.manager_email} />
            </Field>
            <div className="rounded-2xl bg-surface-2 p-3.5 text-sm">
              <p className="mb-1 font-medium text-ink">ตรวจก่อนส่ง</p>
              <p className="text-sub"><b className="text-ink">{cat ? CAT_SHORT[cat.value] : '-'}</b> · {f.location || '-'}</p>
              <p className="line-clamp-2 text-sub">{f.issue_detail || '-'}</p>
              {files.length > 0 && <p className="text-sub">แนบ {files.length} ไฟล์</p>}
            </div>
          </div>
        )}
      </div>

      {/* ปุ่มหลักติดล่างจอ (ระยะนิ้วโป้ง) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 pt-3 backdrop-blur pb-[max(.75rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-2.5">
          {step > 0 && (
            <Button type="button" variant="secondary" size="lg" onClick={() => go(step - 1)} className="w-28 shrink-0" aria-label="ย้อนกลับ">
              <ChevronLeft className="size-5" aria-hidden />ย้อน
            </Button>
          )}
          {last ? (
            <Button type="submit" size="lg" block loading={!!busy} disabled={!svc} data-testid="m-submit">
              <Send className="size-4" aria-hidden />{busy ?? 'ส่งเรื่องให้ ICT'}
            </Button>
          ) : (
            <Button type="submit" size="lg" block disabled={step === 0 && !f.job_category} data-testid="m-next">
              ถัดไป<ChevronRight className="size-5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

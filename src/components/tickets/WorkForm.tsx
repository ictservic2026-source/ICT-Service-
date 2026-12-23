'use client';
import clsx from 'clsx';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { JobCategory, Priority, TicketService } from '@/types';
import type { WorkInput } from '@/lib/workflow/machine';
import { CLOSE_RESULT_LABEL, JOB_CATEGORIES, PRIORITIES } from '@/lib/constants';
import { fmtBaht, fmtDate, fmtEstimate } from '@/lib/utils/format';
import { Field, Input, Select, Textarea } from '@/components/ui/Field';
import { KV } from '@/components/ui/Card';
import { FileInput } from '@/components/forms/FileInput';
import { Attachments } from './Attachments';

export interface WorkFormState {
  staff_name: string; received_date: string; job_category: JobCategory | ''; priority: Priority; asset_id: string;
  inspection_detail: string; action_detail: string; spare_parts_detail: string; repair_cost: string;
  cost_estimate_min: string; cost_estimate_max: string;
  finish_date: string; recommendations: string; additional_notes: string; files: File[];
}

const today = () => new Date().toISOString().slice(0, 10);

/** ticketAsset = รหัสที่ผู้แจ้งกรอก ใช้เป็นค่าเริ่มต้นจนกว่าเจ้าหน้าที่จะบันทึกค่าของตัวเอง */
/** ticketCat = หัวข้อที่ผู้แจ้งเลือกตอนแจ้งงาน (migration 008) ใช้เป็นค่าเริ่มต้นของประเภทงาน — ICO แก้ทับได้ */
export function workStateFrom(svc: TicketService | null, staff: string, ticketAsset?: string | null, ticketCat?: JobCategory | null): WorkFormState {
  return {
    staff_name: svc?.staff_name || staff,
    received_date: svc?.received_date || today(),
    job_category: svc?.job_category || ticketCat || '',
    priority: svc?.priority || 'NORMAL',
    asset_id: svc?.asset_id || (ticketAsset ?? '').trim().toUpperCase(),
    inspection_detail: svc?.inspection_detail || '',
    action_detail: svc?.action_detail || '',
    spare_parts_detail: svc?.spare_parts_detail || '',
    repair_cost: svc?.repair_cost != null ? String(svc.repair_cost) : '',
    cost_estimate_min: svc?.cost_estimate_min != null ? String(svc.cost_estimate_min) : '',
    cost_estimate_max: svc?.cost_estimate_max != null && svc.cost_estimate_max !== svc.cost_estimate_min ? String(svc.cost_estimate_max) : '',
    finish_date: svc?.finish_date || '',
    recommendations: svc?.recommendations || '',
    additional_notes: svc?.additional_notes || '',
    files: [],
  };
}

export function toWorkInput(s: WorkFormState): WorkInput {
  const cost = s.repair_cost.trim() === '' ? null : Math.max(0, Number(s.repair_cost));
  const est = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    cost_estimate_min: est(s.cost_estimate_min), cost_estimate_max: est(s.cost_estimate_max),
    staff_name: s.staff_name, received_date: s.received_date || null, job_category: s.job_category,
    priority: s.priority, asset_id: s.asset_id, inspection_detail: s.inspection_detail, action_detail: s.action_detail,
    spare_parts_detail: s.spare_parts_detail, repair_cost: Number.isFinite(cost as number) ? cost : null,
    finish_date: s.finish_date || null, recommendations: s.recommendations, additional_notes: s.additional_notes,
  };
}

/** ฟอร์มบันทึกงาน (ICO / Direct ITL) — ฟิลด์ตามฟอร์มเดิมใน admin-ico.js */
export function WorkForm({ value, onChange, errors, requesterAsset, exec }: { value: WorkFormState; onChange: (v: WorkFormState) => void; errors?: Partial<Record<keyof WorkFormState, string>>; requesterAsset?: string | null; /** อนุมัติครบแล้ว (ICO_FINAL) — แก้ต่อได้ระหว่างรอ PR / อะไหล่ */ exec?: boolean }) {
  const set = <K extends keyof WorkFormState>(k: K, v: WorkFormState[K]) => onChange({ ...value, [k]: v });
  const extraCount = [value.spare_parts_detail, value.recommendations, value.additional_notes].filter((x) => x.trim()).length + (value.files.length ? 1 : 0);
  const [moreOpen, setMoreOpen] = useState(extraCount > 0);
  return (
    <div className="space-y-5" data-testid="work-form">
      <FormSection n={1} title="ข้อมูลงาน">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="เจ้าหน้าที่ผู้ดำเนินการ" required htmlFor="wf-staff" error={errors?.staff_name}>
            <Input id="wf-staff" data-testid="wf-staff" value={value.staff_name} readOnly className="bg-surface-3" />
          </Field>
          <Field label="วันที่รับงาน" htmlFor="wf-recv"><Input id="wf-recv" type="date" value={value.received_date} onChange={(e) => set('received_date', e.target.value)} /></Field>
          <Field label="ประเภทงาน" htmlFor="wf-cat">
            <Select id="wf-cat" data-testid="wf-cat" value={value.job_category} onChange={(e) => set('job_category', e.target.value as JobCategory | '')}>
              <option value="">— เลือก —</option>
              {JOB_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label={<>รหัสทรัพย์สิน (Asset) <span className="text-xs font-normal text-mute">ไม่บังคับ</span></>} htmlFor="wf-asset" error={errors?.asset_id}
            hint={requesterAsset && requesterAsset.toUpperCase() !== value.asset_id ? `ผู้แจ้งระบุ: ${requesterAsset}` : 'ดูจากสติ๊กเกอร์ทรัพย์สินบนเครื่อง'}>
            <Input id="wf-asset" data-testid="wf-asset" value={value.asset_id} maxLength={60} autoComplete="off" spellCheck={false}
              className="num uppercase" placeholder="เช่น ICT-NB-0123" invalid={!!errors?.asset_id}
              onChange={(e) => set('asset_id', e.target.value.toUpperCase())} />
          </Field>
          <Field label="ความเร่งด่วน" className="lg:col-span-2">
            <div className="flex max-w-sm gap-2" role="radiogroup" aria-label="ความเร่งด่วน">
              {PRIORITIES.map((p) => (
                <label key={p.value} className={clsx('flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border px-3 text-sm font-medium transition',
                  value.priority === p.value ? (p.value === 'URGENT' ? 'border-err bg-[var(--err-bg)] text-err' : 'border-brand bg-brand-pale text-brand-d') : 'border-line-strong text-sub hover:bg-surface-2')}>
                  <input type="radio" name="wf-prio" className="sr-only" checked={value.priority === p.value} onChange={() => set('priority', p.value)} data-testid={`wf-prio-${p.value}`} />{p.label}
                </label>
              ))}
            </div>
          </Field>
        </div>
      </FormSection>

      <FormSection n={2} title="การตรวจสอบและการแก้ไข">
        <div className="grid gap-x-4 gap-y-3 lg:grid-cols-2">
          <Field label="ผลการตรวจสอบ" htmlFor="wf-insp" hint="อาการที่พบ / สาเหตุ"><Textarea id="wf-insp" rows={3} maxLength={2000} value={value.inspection_detail} onChange={(e) => set('inspection_detail', e.target.value)} /></Field>
          <Field label="การให้บริการ / วิธีแก้ไข" required htmlFor="wf-act" error={errors?.action_detail}>
            <Textarea id="wf-act" data-testid="wf-action" rows={3} maxLength={2000} invalid={!!errors?.action_detail} value={value.action_detail} onChange={(e) => set('action_detail', e.target.value)} />
          </Field>
        </div>
      </FormSection>

      <FormSection n={3} title="ค่าใช้จ่ายและวันที่เสร็จ">
        {exec && (
          <p className="mb-3 rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm text-sub" data-testid="wf-exec-note">
            อนุมัติครบแล้ว — อัปเดตรายละเอียดและค่าใช้จ่ายจริงได้เรื่อย ๆ ระหว่างรอ PR / อะไหล่ ไม่ต้องส่งอนุมัติซ้ำ
          </p>
        )}
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={<>ค่าใช้จ่ายประมาณการ (บาท) <span className="text-xs font-normal text-mute">ไม่บังคับ</span></>} htmlFor="wf-est-min" error={errors?.cost_estimate_min}
            hint="ยังไม่รู้ราคาจริง เช่น รอใบเสนอราคา · ใส่ช่องเดียวได้">
            <div className="flex items-center gap-2">
              <Input id="wf-est-min" data-testid="wf-est-min" type="number" min={0} step="0.01" inputMode="decimal" placeholder="ต่ำสุด" aria-label="ประมาณการต่ำสุด"
                invalid={!!errors?.cost_estimate_min} value={value.cost_estimate_min} onChange={(e) => set('cost_estimate_min', e.target.value)} />
              <span className="text-mute" aria-hidden>–</span>
              <Input id="wf-est-max" data-testid="wf-est-max" type="number" min={0} step="0.01" inputMode="decimal" placeholder="สูงสุด" aria-label="ประมาณการสูงสุด"
                invalid={!!errors?.cost_estimate_min} value={value.cost_estimate_max} onChange={(e) => set('cost_estimate_max', e.target.value)} />
            </div>
          </Field>
          <Field label="ค่าใช้จ่ายจริง (บาท)" htmlFor="wf-cost" error={errors?.repair_cost} hint="ใส่เมื่อรู้ยอดจริง · ไม่มีค่าใช้จ่ายให้เว้นว่าง"><Input id="wf-cost" data-testid="wf-cost" type="number" min={0} step="0.01" inputMode="decimal" invalid={!!errors?.repair_cost} value={value.repair_cost} onChange={(e) => set('repair_cost', e.target.value)} /></Field>
          <Field label="วันที่เสร็จ" htmlFor="wf-fin"><Input id="wf-fin" type="date" value={value.finish_date} onChange={(e) => set('finish_date', e.target.value)} /></Field>
        </div>
      </FormSection>

      <section className="rounded-xl border border-line">
        <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} aria-controls="wf-more" data-testid="wf-more-toggle"
          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-surface-2">
          <ChevronDown className={clsx('size-4 text-sub transition', moreOpen && 'rotate-180')} aria-hidden />
          ข้อมูลเพิ่มเติม <span className="font-normal text-mute">ไม่บังคับ · การแก้ไขเพิ่มเติม ข้อเสนอแนะ หมายเหตุ ไฟล์แนบ</span>
          {extraCount > 0 && <span className="num ml-auto rounded-full bg-brand-pale px-2 text-xs text-brand-d">กรอกแล้ว {extraCount}</span>}
        </button>
        {moreOpen && (
          <div id="wf-more" className="grid gap-x-4 gap-y-3 border-t border-line p-4 lg:grid-cols-2">
            <Field label="การแก้ไขเพิ่มเติม" htmlFor="wf-parts"><Textarea id="wf-parts" rows={2} maxLength={1000} value={value.spare_parts_detail} onChange={(e) => set('spare_parts_detail', e.target.value)} /></Field>
            <Field label="ข้อเสนอแนะ" htmlFor="wf-rec"><Textarea id="wf-rec" rows={2} maxLength={1000} value={value.recommendations} onChange={(e) => set('recommendations', e.target.value)} /></Field>
            <Field label="หมายเหตุเพิ่มเติม" htmlFor="wf-note"><Textarea id="wf-note" rows={2} maxLength={1000} value={value.additional_notes} onChange={(e) => set('additional_notes', e.target.value)} /></Field>
            <div><FileInput files={value.files} onChange={(f) => set('files', f)} label="แนบไฟล์ผลการดำเนินงาน" max={5} testId="wf-files" /></div>
          </div>
        )}
      </section>
    </div>
  );
}

function FormSection({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
        <span className="num flex size-6 items-center justify-center rounded-full bg-brand-pale text-xs font-bold text-brand-d">{n}</span>{title}
      </h4>
      {children}
    </section>
  );
}

/** ช่องบังคับที่ยังไม่ได้กรอก — ใช้แสดงข้างปุ่มบันทึก (id = element ที่จะเลื่อนไปหา) */
export function workMissing(s: WorkFormState): { id: string; label: string }[] {
  const m: { id: string; label: string }[] = [];
  if (!s.staff_name.trim()) m.push({ id: 'wf-staff', label: 'เจ้าหน้าที่ผู้ดำเนินการ' });
  if (!s.action_detail.trim()) m.push({ id: 'wf-act', label: 'การให้บริการ / วิธีแก้ไข' });
  if (s.repair_cost && (!Number.isFinite(Number(s.repair_cost)) || Number(s.repair_cost) < 0)) m.push({ id: 'wf-cost', label: 'ค่าใช้จ่ายไม่ถูกต้อง' });
  const estErr = estimateError(s);
  if (estErr) m.push({ id: 'wf-est-min', label: estErr });
  return m;
}

/** ตรวจค่าใช้จ่ายประมาณการ: ตัวเลข ≥ 0 และต่ำสุด ≤ สูงสุด */
export function estimateError(s: Pick<WorkFormState, 'cost_estimate_min' | 'cost_estimate_max'>): string | null {
  const vals = [s.cost_estimate_min, s.cost_estimate_max].map((v) => v.trim());
  if (vals.some((v) => v && (!Number.isFinite(Number(v)) || Number(v) < 0))) return 'ค่าใช้จ่ายประมาณการไม่ถูกต้อง';
  if (vals[0] && vals[1] && Number(vals[0]) > Number(vals[1])) return 'ประมาณการ: ต่ำสุดมากกว่าสูงสุด';
  return null;
}

/** สรุปสั้นของสิ่งที่กรอก — แสดงข้างปุ่มบันทึก จะได้ไม่ต้องเลื่อนขึ้นไปเช็ก */
export function workSummary(s: WorkFormState): string[] {
  const cat = JOB_CATEGORIES.find((c) => c.value === s.job_category)?.label;
  const est = fmtEstimate(s.cost_estimate_min.trim() || null, s.cost_estimate_max.trim() || null);
  const cost = s.repair_cost.trim() && Number.isFinite(Number(s.repair_cost)) && Number(s.repair_cost) > 0 ? fmtBaht(Number(s.repair_cost))
    : est ? `ประมาณ ${est}` : 'ไม่มีค่าใช้จ่าย';
  return [cat ? `ประเภท ${cat}` : 'ยังไม่เลือกประเภท', s.asset_id ? `Asset ${s.asset_id}` : 'ไม่ระบุ Asset', cost, s.priority === 'URGENT' ? 'ด่วน' : 'ปกติ'];
}

/** มุมมองอ่านอย่างเดียว */
export function WorkView({ svc }: { svc: TicketService | null }) {
  if (!svc) return <p className="py-6 text-center text-sm text-mute">ยังไม่มีการบันทึกรายละเอียดงาน</p>;
  return (
    <div data-testid="work-view">
      <KV k="ผู้ดำเนินการ" v={`${svc.staff_name || '—'} (${svc.work_owner === 'ITL' ? 'Direct ITL' : 'ICO'})`} />
      <KV k="วันที่รับงาน" v={fmtDate(svc.received_date)} />
      <KV k="ประเภทงาน" v={svc.job_category} />
      <KV k="รหัสทรัพย์สิน (Asset)" v={svc.asset_id} />
      <KV k="ความเร่งด่วน" v={svc.priority === 'URGENT' ? 'ด่วน' : 'ปกติ'} />
      <KV k="ผลการตรวจสอบ" v={svc.inspection_detail} />
      <KV k="การให้บริการ" v={svc.action_detail} />
      <KV k="การแก้ไขเพิ่มเติม" v={svc.spare_parts_detail} />
      <KV k="ค่าใช้จ่ายจริง" v={Number(svc.repair_cost) > 0 ? fmtBaht(svc.repair_cost) : fmtEstimate(svc.cost_estimate_min, svc.cost_estimate_max) ? 'ยังไม่มียอดจริง' : fmtBaht(svc.repair_cost)} />
      {fmtEstimate(svc.cost_estimate_min, svc.cost_estimate_max) && <KV k="ค่าใช้จ่ายประมาณการ" v={fmtEstimate(svc.cost_estimate_min, svc.cost_estimate_max)} />}
      <KV k="วันที่เสร็จ" v={fmtDate(svc.finish_date)} />
      <KV k="ข้อเสนอแนะ" v={svc.recommendations} />
      <KV k="หมายเหตุ" v={svc.additional_notes} />
      {svc.close_result && <KV k="ผลลัพธ์" v={CLOSE_RESULT_LABEL[svc.close_result] ?? svc.close_result} />}
      {svc.close_summary && <KV k="สรุปปิดงาน" v={svc.close_summary} />}
      {svc.attachment_urls && svc.attachment_urls.length > 0 && <div className="mt-3"><Attachments docs={svc.attachment_urls} /></div>}
    </div>
  );
}

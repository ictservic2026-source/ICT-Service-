'use client';
import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { FileInput } from '@/components/forms/FileInput';

/** แนบเอกสารเพิ่มในขั้นที่ฟอร์มงานล็อกแล้ว (เช่น รอ ITL / รอ IT Manager) — เพิ่มไฟล์ได้อย่างเดียว ไม่แก้ข้อมูลงาน */
export function AddFiles({ onSubmit, busy }: { onSubmit: (files: File[], note: string) => Promise<boolean>; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const close = () => { setOpen(false); setFiles([]); setNote(''); };
  if (!open) return <Button variant="secondary" size="sm" onClick={() => setOpen(true)} data-testid="btn-add-files"><Paperclip className="size-4" />แนบเอกสารเพิ่ม</Button>;
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface-2 p-4" data-testid="add-files">
      <h4 className="text-sm font-semibold">แนบเอกสารเพิ่ม</h4>
      <FileInput files={files} onChange={setFiles} label="เลือกไฟล์" max={5} testId="add-files-input" />
      <Field label="หมายเหตุ (ไม่บังคับ)" htmlFor="add-files-note"><Input id="add-files-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="เช่น ใบเสนอราคาฉบับล่าสุด" /></Field>
      <p className="text-xs text-mute">แนบแล้วลบเองไม่ได้ · ประวัติงานบันทึกชื่อผู้แนบ ชื่อไฟล์ และเวลา · รายละเอียดงานและขั้นอนุมัติไม่เปลี่ยน</p>
      <div className="flex gap-2">
        <Button size="sm" loading={busy} disabled={!files.length} onClick={async () => { if (await onSubmit(files, note)) close(); }} data-testid="add-files-save">แนบ{files.length ? ` ${files.length} ไฟล์` : 'ไฟล์'}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={close}>ยกเลิก</Button>
      </div>
    </div>
  );
}

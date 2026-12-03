'use client';
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ImageUp, PenLine, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SignaturePad, type SignatureHandle } from '@/components/ui/SignaturePad';
import { clearMySignature, getMySignature, saveMySignature } from '@/lib/services/mySignature';

/** แจ้งทุกจุดบนหน้า (แถบบน / หน้าต่างงาน) ให้โหลดลายเซ็นใหม่เมื่อมีการเปลี่ยน */
const EVT = 'ict-signature-changed';
/**
 * แปลงรูปลายเซ็นที่อัปโหลด (สแกน/ถ่ายรูปบนกระดาษขาว) เป็น PNG พื้นใส
 * พิกเซลที่สว่างใกล้ขาวจะโปร่งใส เพื่อวางทับเส้นตารางของ PDF ได้สวย
 */
async function toTransparentPng(file: File): Promise<Blob> {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('เปิดรูปไม่ได้ — ใช้ไฟล์ PNG หรือ JPG')); i.src = src;
    });
    const k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h); const px = d.data;
    // หาสีพื้นกระดาษจากภาพจริง (ค่าความสว่างที่ percentile 75 — กระดาษกินพื้นที่ส่วนใหญ่)
    // รองรับรูปถ่ายที่กระดาษออกเทา/ฟ้า/เหลือง ไม่ใช่ขาวล้วน
    const lums = new Float32Array(px.length / 4);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      lums[j] = l; hist[l | 0]++;
    }
    let acc = 0, bg = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= lums.length * 0.75) { bg = v; break; } }
    const solid = bg * 0.55, clear = bg * 0.82;          // เข้มกว่า 55% ของพื้น = หมึกเต็ม · สว่างกว่า 82% = พื้น
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const l = lums[j];
      if (l >= clear) { px[i + 3] = 0; continue; }
      const a = l <= solid ? 1 : (clear - l) / (clear - solid);
      // ทำหมึกให้เข้มสม่ำเสมอ (น้ำเงินเข้ม) ไม่ติดสีกระดาษมาที่ขอบเส้น
      px[i] = 20; px[i + 1] = 40; px[i + 2] = 74; px[i + 3] = Math.round(255 * a);
    }
    ctx.putImageData(d, 0, 0);
    return await canvasToPng(trimCanvas(c, 0.004));
  } finally { URL.revokeObjectURL(src); }
}

/**
 * ตัดขอบว่างรอบลายเซ็นออก (เหลือขอบ 6px) — แถว/คอลัมน์ที่มีจุดหมึกน้อยกว่า noise × ความยาว ถือเป็นฝุ่น/เงา ไม่นับ
 * ทำให้ลายเซ็นใหญ่เต็มช่องเล็กๆ ใน PDF และตัวอย่างในหน้าจอไม่มีพื้นที่ว่างเกิน
 */
function trimCanvas(c: HTMLCanvasElement, noise = 0): HTMLCanvasElement {
  const { width: w, height: h } = c;
  const px = c.getContext('2d')!.getImageData(0, 0, w, h).data;
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 24) { rows[y]++; cols[x]++; }
  const rMin = Math.max(1, Math.round(w * noise)), cMin = Math.max(1, Math.round(h * noise));
  let y0 = rows.findIndex((n) => n >= rMin), x0 = cols.findIndex((n) => n >= cMin);
  if (y0 < 0 || x0 < 0) return c;                       // ไม่พบหมึก → ใช้รูปเดิม
  let y1 = h - 1; while (y1 > y0 && rows[y1] < rMin) y1--;
  let x1 = w - 1; while (x1 > x0 && cols[x1] < cMin) x1--;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
const canvasToPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('แปลงรูปไม่สำเร็จ'))), 'image/png'));

/** ลายเซ็นที่วาด: ตัดขอบว่างก่อนบันทึก */
async function trimPng(blob: Blob): Promise<Blob> {
  const src = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return await canvasToPng(trimCanvas(c));
  } catch { return blob; } finally { URL.revokeObjectURL(src); }
}

const announce = (url: string | null) => window.dispatchEvent(new CustomEvent<string | null>(EVT, { detail: url }));

/** โหลดลายเซ็นประจำตัว + ติดตามการเปลี่ยนแปลงจากจุดอื่นบนหน้า */
export function useMySignature(userId: string | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let off = false;
    getMySignature(userId).then((u) => { if (!off) setUrl(u); }).catch(() => {}).finally(() => { if (!off) setLoaded(true); });
    const on = (e: Event) => setUrl((e as CustomEvent<string | null>).detail);
    window.addEventListener(EVT, on);
    return () => { off = true; window.removeEventListener(EVT, on); };
  }, [userId]);
  return { url, loaded };
}

/** หน้าต่าง "ลายเซ็นของฉัน" — เพิ่ม / เซ็นใหม่ / ลบ (เปิดได้จากแถบบนทุกหน้า หรือในหน้าจัดการงาน) */
export function MySignatureDialog({ userId, open, onClose, onSaved }: {
  userId: string; open: boolean; onClose: () => void; onSaved?: (url: string) => void;
}) {
  const toast = useToast();
  const { url } = useMySignature(userId);
  const [redraw, setRedraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [has, setHas] = useState(false);
  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [upBlob, setUpBlob] = useState<Blob | null>(null);
  const [upUrl, setUpUrl] = useState<string | null>(null);
  const pad = useRef<SignatureHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const setUpload = (b: Blob | null) => { setUpBlob(b); setUpUrl((old) => { if (old) URL.revokeObjectURL(old); return b ? URL.createObjectURL(b) : null; }); };
  useEffect(() => { if (open) { setRedraw(false); setHas(false); setMode('draw'); setUpload(null); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  const drawing = !url || redraw;
  const ready = mode === 'draw' ? has : !!upBlob;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { toast.error('รองรับเฉพาะรูป PNG / JPG'); return; }
    if (f.size > 5 * 1024 * 1024) { toast.error('ไฟล์ใหญ่เกิน 5 MB'); return; }
    try { setUpload(await toTransparentPng(f)); } catch (e) { toast.error(e instanceof Error ? e.message : 'เปิดรูปไม่ได้'); }
  };

  const save = async () => {
    const drawn = mode === 'draw' ? await pad.current?.toBlob() : null;
    const blob = mode === 'upload' ? upBlob : drawn ? await trimPng(drawn) : null;
    if (!blob) { toast.error(mode === 'upload' ? 'กรุณาเลือกรูปลายเซ็นก่อน' : 'กรุณาวาดลายเซ็นก่อนบันทึก'); return; }
    setBusy(true);
    try {
      const u = await saveMySignature(userId, blob);
      announce(u); onSaved?.(u); onClose();
      toast.success('บันทึกลายเซ็นแล้ว — ใช้ซ้ำได้ทุกงาน');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'บันทึกลายเซ็นไม่สำเร็จ'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await clearMySignature(userId); announce(null); toast.success('ลบลายเซ็นแล้ว'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'ลบลายเซ็นไม่สำเร็จ'); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="ลายเซ็นของฉัน" size="sm" z={80}
      subtitle={!drawing ? 'ใช้แนบตอนส่งต่อ / อนุมัติ และวางลงใบงาน PDF' : mode === 'draw' ? 'วาดให้เต็มกรอบ ระบบตัดขอบว่างให้อัตโนมัติ' : 'ใช้รูปลายเซ็นบนกระดาษขาว ระบบทำพื้นหลังให้โปร่งใส'}
      footer={<div className="flex w-full items-center justify-end gap-2">
        {url && !drawing && <Button variant="ghost" onClick={remove} loading={busy} className="mr-auto text-sub hover:text-err" data-testid="sig-delete"><Trash2 className="size-4" />ลบลายเซ็น</Button>}
        {url && redraw && <Button variant="ghost" onClick={() => setRedraw(false)} className="mr-auto">ใช้ลายเซ็นเดิม</Button>}
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
        {drawing
          ? <Button onClick={save} loading={busy} disabled={!ready} data-testid="sig-save">บันทึกลายเซ็น</Button>
          : <Button onClick={() => setRedraw(true)} data-testid="sig-redraw"><PenLine className="size-4" />เซ็นใหม่</Button>}
      </div>}>
      {drawing ? (
        <div>
          <div role="tablist" className="mb-3 inline-flex rounded-xl bg-surface-3 p-1">
            {([['draw', 'วาดลายเซ็น', PenLine], ['upload', 'อัปโหลดรูป', ImageUp]] as const).map(([m, l, Icon]) => (
              <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`sig-mode-${m}`}
                className={clsx('inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition', mode === m ? 'bg-surface text-ink shadow-card' : 'text-sub')}>
                <Icon className="size-4" aria-hidden />{l}
              </button>
            ))}
          </div>
          {mode === 'draw'
            ? <SignaturePad ref={pad} drawOnly height={170} onChange={(s) => setHas(s.hasDrawing)} />
            : (
              <div>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-testid="sig-file"
                  onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
                <button type="button" onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files?.[0]); }}
                  className="flex h-[170px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-white p-3 text-sm text-sub transition hover:border-brand">
                  {upUrl
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={upUrl} alt="ตัวอย่างลายเซ็น" className="max-h-full max-w-full object-contain" data-testid="sig-upload-preview" />
                    : <><ImageUp className="size-6 text-mute" aria-hidden />กดเลือกรูป หรือลากไฟล์มาวางตรงนี้<span className="text-xs text-mute">PNG / JPG ไม่เกิน 5 MB · ครอปให้เหลือแค่ลายเซ็นจะคมที่สุด</span></>}
                </button>
                {upUrl && <button type="button" onClick={() => fileRef.current?.click()} className="mt-2 text-xs text-sub hover:text-brand">เลือกรูปอื่น</button>}
              </div>
            )}
        </div>
      ) : (
          <div className="flex h-[170px] items-center justify-center rounded-xl border border-line bg-white p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url!} alt="ลายเซ็นของฉัน" className="max-h-full max-w-full object-contain" data-testid="sig-preview" />
          </div>
      )}
    </Modal>
  );
}

/**
 * แถบลายเซ็นในหน้าจัดการงาน — แนบลายเซ็นประจำตัวไปกับการส่งต่อ/อนุมัติ
 * ลายเซ็นที่แนบจะถูกวางบนใบงาน FM-IC-001 (PDF) ในช่องของ ICO / ITL / IT Manager
 */
export function StaffSignature({ userId, roleLabel, attach, onAttach, onUrl, compact }: {
  userId: string; roleLabel: string; attach: boolean; onAttach: (v: boolean) => void; onUrl: (url: string | null) => void;
  /** แถบเล็กบรรทัดเดียว สำหรับท้ายใบงาน (ติ๊ก + รูปเล็ก กดรูปเพื่อแก้) */
  compact?: boolean;
}) {
  const { url, loaded } = useMySignature(userId);
  const [open, setOpen] = useState(false);
  useEffect(() => { onUrl(url); }, [url, onUrl]);

  if (!loaded) return null;
  const dialog = <MySignatureDialog userId={userId} open={open} onClose={() => setOpen(false)} onSaved={() => onAttach(true)} />;
  if (compact) return (
    <div className="flex items-center gap-1.5" data-testid="staff-signature">
      {url ? (
        <>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-ink" title={`แนบลายเซ็น${roleLabel}ลงใบงาน (PDF)`}>
            <input type="checkbox" checked={attach} onChange={(e) => onAttach(e.target.checked)} className="size-4 accent-[var(--brand)]" data-testid="sig-attach" />
            แนบลายเซ็น
          </label>
          <button type="button" onClick={() => setOpen(true)} title="แก้ลายเซ็น" aria-label="แก้ลายเซ็น"
            className="rounded-md bg-white px-1.5 ring-1 ring-line transition hover:ring-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="ลายเซ็นของฉัน" className={`h-7 max-w-24 object-contain ${attach ? '' : 'opacity-40'}`} />
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setOpen(true)} data-testid="sig-add" title={`ยังไม่มีลายเซ็น — เซ็นครั้งเดียว ระบบวางลงช่อง${roleLabel}ใน PDF ให้ทุกงาน`}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-line-strong px-2.5 text-[13px] font-medium text-brand-d hover:bg-brand-pale">
          <PenLine className="size-3.5" aria-hidden />เพิ่มลายเซ็น
        </button>
      )}
      {dialog}
    </div>
  );
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2" data-testid="staff-signature">
      {url ? (
        <>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={attach} onChange={(e) => onAttach(e.target.checked)} className="size-4 accent-[var(--brand)]" data-testid="sig-attach" />
            แนบลายเซ็น{roleLabel}ลงใบงาน (PDF)
          </label>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="ลายเซ็นของฉัน" className={`h-9 max-w-40 rounded-md bg-white object-contain px-2 ring-1 ring-line ${attach ? '' : 'opacity-40'}`} />
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)} className="ml-auto"><PenLine className="size-3.5" />แก้ลายเซ็น</Button>
        </>
      ) : (
        <>
          <span className="text-[13px] text-sub">ยังไม่มีลายเซ็น — เซ็นครั้งเดียว ระบบจะวางลงช่อง{roleLabel}ในใบงาน PDF ให้ทุกงาน</span>
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)} className="ml-auto" data-testid="sig-add"><PenLine className="size-3.5" />เพิ่มลายเซ็น</Button>
        </>
      )}
      <MySignatureDialog userId={userId} open={open} onClose={() => setOpen(false)} onSaved={() => onAttach(true)} />
    </div>
  );
}

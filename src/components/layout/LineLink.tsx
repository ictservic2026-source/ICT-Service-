'use client';
import { useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import { Check, Copy, MessageCircle, RefreshCw, Unlink } from 'lucide-react';
import { useToast } from '@/hooks';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { dataSource } from '@/lib/services';
import { createLineLinkCode, getLineLink, LINE_OA_URL, mockConfirmLineLink, unlinkLine, type LineLinkInfo } from '@/lib/services/lineLink';
import { fmtDateTime } from '@/lib/utils/format';

/**
 * ปุ่ม "เชื่อม LINE" บนแถบบน + หน้าต่างผูกบัญชี
 * 1) แอด LINE OA  2) กดสร้างรหัส 6 หลัก  3) พิมพ์รหัสในแชต → หน้าต่างเปลี่ยนเป็น "เชื่อมแล้ว" เอง (เช็กทุก 3 วินาที)
 */
export function LineLinkButton({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<LineLinkInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const refresh = useCallback(async () => {
    try { setLink(await getLineLink(userId)); } catch { /* ignore */ } finally { setLoaded(true); }
  }, [userId]);
  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="btn-line-link"
        title={link ? 'เชื่อม LINE แล้ว — ได้รับแจ้งงานและสั่งงานผ่านแชต' : 'เชื่อม LINE เพื่อรับแจ้งงานและสั่งงานผ่านแชต'}
        className={clsx('inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition',
          loaded && !link ? 'bg-[#e8f7ee] text-[#1f7a46] hover:brightness-95' : 'text-sub hover:bg-surface-3 hover:text-ink')}>
        <MessageCircle className="size-4" aria-hidden />
        <span className="hidden sm:inline">{link ? 'LINE' : 'เชื่อม LINE'}</span>
        {link && <Check className="size-3.5 text-ok" aria-label="เชื่อมแล้ว" />}
      </button>
      {open && <LineLinkDialog userId={userId} link={link} onClose={() => setOpen(false)} onChange={refresh} />}
    </>
  );
}

function LineLinkDialog({ userId, link, onClose, onChange }: {
  userId: string; link: LineLinkInfo | null; onClose: () => void; onChange: () => Promise<void>;
}) {
  const toast = useToast();
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0);
  const mock = dataSource() === 'mock';

  const make = async () => {
    setBusy(true);
    try { setCode(await createLineLinkCode()); } catch (e) { toast.error(e instanceof Error ? e.message : 'สร้างรหัสไม่สำเร็จ'); }
    finally { setBusy(false); }
  };
  // นับถอยหลัง + เช็กว่าผูกสำเร็จหรือยัง ระหว่างรอผู้ใช้พิมพ์รหัสในแชต
  useEffect(() => {
    if (!code || link) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(code.expires_at).getTime() - Date.now()) / 1000)));
    tick();
    const t1 = window.setInterval(tick, 1000);
    const t2 = window.setInterval(() => { void onChange(); }, 3000);
    return () => { window.clearInterval(t1); window.clearInterval(t2); };
  }, [code, link, onChange]);
  useEffect(() => { if (link && code) { setCode(null); toast.success('เชื่อม LINE เรียบร้อย'); } }, [link, code, toast]);

  const unlink = async () => {
    setBusy(true);
    try { await unlinkLine(userId); await onChange(); toast.success('ยกเลิกการเชื่อม LINE แล้ว'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'ยกเลิกไม่สำเร็จ'); }
    finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(code!.code); toast.success('คัดลอกรหัสแล้ว'); } catch { /* ignore */ } };
  const expired = !!code && left <= 0;

  return (
    <Modal open onClose={onClose} title="เชื่อม LINE" size="sm" z={80}
      subtitle={link ? 'บัญชีนี้รับแจ้งงานและสั่งงานผ่านแชต LINE ได้แล้ว' : 'รับแจ้งงานตามบทบาท และอนุมัติ/อัปเดตสถานะผ่านแชตได้'}
      footer={<div className="flex w-full items-center justify-end gap-2">
        {link && <Button variant="ghost" onClick={unlink} loading={busy} className="mr-auto text-sub hover:text-err" data-testid="line-unlink"><Unlink className="size-4" />ยกเลิกการเชื่อม</Button>}
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
      </div>}>
      {link ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-4" data-testid="line-linked">
          <span className="grid size-10 place-items-center rounded-full bg-[#e8f7ee] text-[#1f7a46]"><Check className="size-5" /></span>
          <div className="text-sm">
            <p className="font-medium text-ink">เชื่อมแล้ว{link.line_name ? ` · ${link.line_name}` : ''}</p>
            <p className="text-sub">ตั้งแต่ {fmtDateTime(link.linked_at)} · พิมพ์ &quot;ช่วยเหลือ&quot; ในแชตเพื่อดูคำสั่ง</p>
          </div>
        </div>
      ) : (
        <ol className="flex flex-col gap-4 text-sm">
          <li className="flex gap-3">
            <Step n={1} />
            <div className="flex-1">
              <p className="font-medium text-ink">แอด LINE OA ของ ICT เป็นเพื่อน</p>
              {LINE_OA_URL
                ? <a href={LINE_OA_URL} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-[#06c755] px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-95">
                    <MessageCircle className="size-4" />เพิ่มเพื่อนใน LINE</a>
                : <p className="text-sub">ค้นหา LINE OA ของแผนก ICT แล้วกดเพิ่มเพื่อน</p>}
            </div>
          </li>
          <li className="flex gap-3">
            <Step n={2} />
            <div className="flex-1">
              <p className="font-medium text-ink">สร้างรหัส แล้วพิมพ์รหัสนี้ในแชต</p>
              {code && !expired ? (
                <div className="mt-2 flex items-center gap-3">
                  <button type="button" onClick={copy} title="คัดลอกรหัส" data-testid="line-code"
                    className="num rounded-xl border-2 border-dashed border-brand/40 bg-brand-pale px-4 py-2 text-2xl font-semibold tracking-[.3em] text-brand-d">{code.code}</button>
                  <div className="text-xs text-sub">
                    <button type="button" onClick={copy} className="inline-flex items-center gap-1 hover:text-brand"><Copy className="size-3.5" />คัดลอก</button>
                    <p className="mt-1 num">หมดอายุใน {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
                  </div>
                </div>
              ) : (
                <Button size="sm" className="mt-2" onClick={make} loading={busy} data-testid="line-make-code">
                  {expired ? <><RefreshCw className="size-3.5" />รหัสหมดอายุ — สร้างใหม่</> : 'สร้างรหัส 6 หลัก'}
                </Button>
              )}
            </div>
          </li>
          <li className="flex gap-3">
            <Step n={3} />
            <div className="flex-1">
              <p className="font-medium text-ink">รอบอตตอบว่า &quot;เชื่อมบัญชีแล้ว&quot;</p>
              <p className="text-sub">{code && !expired ? 'กำลังรอ… หน้าต่างนี้จะเปลี่ยนเองเมื่อเชื่อมสำเร็จ' : 'รหัสใช้ได้ 10 นาที และใช้ได้ครั้งเดียว'}</p>
              {mock && code && !expired && (
                <button type="button" className="mt-1 text-xs text-brand hover:underline" onClick={async () => { mockConfirmLineLink(userId); await onChange(); }}>
                  (โหมดทดลอง) จำลองว่าพิมพ์รหัสในแชตแล้ว
                </button>
              )}
            </div>
          </li>
        </ol>
      )}
    </Modal>
  );
}

const Step = ({ n }: { n: number }) => (
  <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-brand-pale text-xs font-semibold text-brand-d">{n}</span>
);

'use client';
/**
 * /admin — ศูนย์ดูแลระบบ (ADMIN เท่านั้น)
 *  ผู้ใช้และสิทธิ์ · สิทธิ์แต่ละบทบาท · สุขภาพระบบ · ประวัติที่ Admin ทำ
 * งานที่ต้องใช้สิทธิ์สูงทำผ่าน /api/admin (ตรวจซ้ำฝั่งเซิร์ฟเวอร์ว่าเป็น ADMIN)
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { Activity, Check, Eye, History, KeyRound, Link2Off, Mail, RefreshCw, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import type { Role } from '@/types';
import { LOG_STATUS_TH, ROLE_LABEL, STEP_LABEL } from '@/lib/constants';
import { fmtDateTime } from '@/lib/utils/format';
import { getSupabase } from '@/lib/supabase/client';
import { useConfirm, useServices, useSession, useToast } from '@/hooks';
import { StaffShell, STAFF_NAV } from '@/components/layout/StaffShell';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Input, Select } from '@/components/ui/Field';
import { Tabs } from '@/components/ui/Tabs';
import { BOT_PERMS, NOTIFY_PERMS, WORK_PERMS, type Cell, type PermGroup } from '@/lib/admin/permissions';

type Tab = 'users' | 'perms' | 'health' | 'activity';
const ROLES: Role[] = ['ICO', 'ITL', 'ITM', 'ADMIN'];
const ROLE_SHORT: Record<Role, string> = { ICO: 'ICO', ITL: 'ITL', ITM: 'IT Manager', ADMIN: 'Admin' };
const ROLE_TONE: Record<Role, 'purple' | 'orange' | 'cyan' | 'green'> = { ICO: 'purple', ITL: 'orange', ITM: 'cyan', ADMIN: 'green' };

async function api<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data } = await getSupabase().auth.getSession();
  const r = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ action, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j as T;
}

export default function AdminPage() {
  const svc = useServices();
  const [tab, setTab] = useState<Tab>('users');
  const live = svc?.source === 'supabase';
  return (
    <StaffShell roles={['ADMIN']} title="ศูนย์ดูแลระบบ" subtitle="จัดการผู้ใช้ ดูสิทธิ์แต่ละบทบาท และตรวจว่าระบบทำงานปกติไหม" wide>
      <Tabs<Tab> className="mb-4" value={tab} onChange={setTab} tabs={[
        { id: 'users', label: <><Users className="size-4" />ผู้ใช้และสิทธิ์</> },
        { id: 'perms', label: <><ShieldCheck className="size-4" />สิทธิ์แต่ละบทบาท</> },
        { id: 'health', label: <><Activity className="size-4" />สุขภาพระบบ</> },
        { id: 'activity', label: <><History className="size-4" />ประวัติที่ Admin ทำ</> },
      ]} />
      {tab === 'perms' ? <PermsTab /> : !live
        ? <Card><EmptyState title="ส่วนนี้ใช้ได้กับฐานข้อมูลจริง (Supabase)" hint="โหมด Mock ใช้หน้า ศูนย์ทดสอบ สลับบทบาทแทน" /></Card>
        : tab === 'users' ? <UsersTab /> : tab === 'health' ? <HealthTab /> : <ActivityTab />}
    </StaffShell>
  );
}

/* ───────────────────────────── ผู้ใช้และสิทธิ์ ───────────────────────────── */
interface StaffRow {
  id: string; display_name: string; role: Role; is_active: boolean; email: string;
  last_sign_in_at: string | null; invited: boolean; line_name: string | null; line_linked_at: string | null;
}

function UsersTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const { setViewAs } = useSession();
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [me, setMe] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [showOff, setShowOff] = useState(false);

  const load = useCallback(async () => {
    setErr(null);
    try { const r = await api<{ me: string; users: StaffRow[] }>('users'); setRows(r.users); setMe(r.me); }
    catch (e) { setErr(e instanceof Error ? e.message : 'โหลดไม่สำเร็จ'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(key: string, action: string, body: Record<string, unknown>, ok: string) {
    setBusy(key);
    try { const r = await api<{ note?: string }>(action, body); toast.success(r.note ?? ok); await load(); return true; }
    catch (e) { toast.error(e instanceof Error ? e.message : 'ทำรายการไม่สำเร็จ'); return false; }
    finally { setBusy(null); }
  }
  async function changeRole(u: StaffRow, role: Role) {
    if (role === u.role) return;
    if (!(await confirm({ title: `เปลี่ยนบทบาท ${u.display_name}?`, message: `จาก ${ROLE_LABEL[u.role]} เป็น ${ROLE_LABEL[role]} · มีผลตอนผู้ใช้โหลดหน้าใหม่ งานและประวัติเดิมไม่เปลี่ยน`, confirmText: 'เปลี่ยนบทบาท' }))) return;
    await act(u.id, 'update', { id: u.id, role }, 'เปลี่ยนบทบาทแล้ว');
  }
  async function toggleActive(u: StaffRow) {
    const off = u.is_active;
    if (!(await confirm({
      title: off ? `ปิดใช้งาน ${u.display_name}?` : `เปิดใช้งาน ${u.display_name} อีกครั้ง?`,
      message: off ? 'เข้าสู่ระบบและใช้บอต LINE ไม่ได้ ข้อมูลและประวัติงานเดิมยังอยู่ครบ เปิดกลับได้ทุกเมื่อ' : 'ผู้ใช้จะเข้าสู่ระบบได้ด้วยรหัสเดิม',
      confirmText: off ? 'ปิดใช้งาน' : 'เปิดใช้งาน', tone: off ? 'danger' : 'primary',
    }))) return;
    await act(u.id, 'update', { id: u.id, is_active: !off }, off ? 'ปิดใช้งานแล้ว' : 'เปิดใช้งานแล้ว');
  }
  async function unlinkLine(u: StaffRow) {
    if (!(await confirm({ title: `ยกเลิกการผูก LINE ของ ${u.display_name}?`, message: 'จะไม่ได้รับการ์ดแจ้งเตือนและใช้บอตไม่ได้ จนกว่าจะผูกใหม่จากปุ่ม LINE บนหน้าเว็บ', confirmText: 'ยกเลิกการผูก', tone: 'danger' }))) return;
    await act(u.id, 'unlink_line', { id: u.id }, 'ยกเลิกการผูก LINE แล้ว');
  }
  async function resetPw(u: StaffRow) {
    if (!(await confirm({ title: 'ส่งลิงก์ตั้งรหัสผ่านใหม่?', message: `ระบบส่งอีเมลไปที่ ${u.email || 'อีเมลของผู้ใช้'} · Admin ไม่เห็นรหัสผ่านของใคร`, confirmText: 'ส่งอีเมล' }))) return;
    await act(u.id, 'reset_password', { id: u.id }, 'ส่งอีเมลแล้ว');
  }

  const counts = useMemo(() => {
    const c: Record<Role, number> = { ICO: 0, ITL: 0, ITM: 0, ADMIN: 0 };
    for (const u of rows ?? []) if (u.is_active) c[u.role]++;
    return c;
  }, [rows]);
  const shown = (rows ?? []).filter((u) => showOff || u.is_active);
  const offCount = (rows ?? []).filter((u) => !u.is_active).length;

  if (err) return <Card><EmptyState title="โหลดรายชื่อไม่สำเร็จ" hint={err} action={<Button variant="secondary" onClick={load}><RefreshCw className="size-4" />ลองใหม่</Button>} /></Card>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {ROLES.map((r) => <Badge key={r} tone={ROLE_TONE[r]}>{ROLE_SHORT[r]} {counts[r]} คน</Badge>)}
        <span className="flex-1" />
        {offCount > 0 && <label className="flex items-center gap-1.5 text-[13px] text-sub"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} className="accent-[var(--brand)]" />แสดงบัญชีที่ปิดใช้งาน ({offCount})</label>}
        <Button size="sm" onClick={() => setAdding((v) => !v)} data-testid="btn-add-staff"><UserPlus className="size-4" />เพิ่มเจ้าหน้าที่</Button>
      </div>

      {adding && <InviteForm onDone={() => { setAdding(false); void load(); }} onCancel={() => setAdding(false)} />}

      <Card>
        {!rows ? <p className="p-6 text-sm text-sub">กำลังโหลด…</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-sub">
                <tr><th className="px-4 py-2.5 font-medium">เจ้าหน้าที่</th><th className="px-3 py-2.5 font-medium">บทบาท</th><th className="px-3 py-2.5 font-medium">LINE</th><th className="px-3 py-2.5 font-medium">เข้าใช้ล่าสุด</th><th className="px-4 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((u) => (
                  <UserRow key={u.id} u={u} isMe={u.id === me} busy={busy === u.id} open={open === u.id}
                    onToggle={() => setOpen(open === u.id ? null : u.id)}
                    onRole={(r) => changeRole(u, r)} onActive={() => toggleActive(u)} onUnlink={() => unlinkLine(u)} onReset={() => resetPw(u)}
                    onRename={(n) => act(u.id, 'update', { id: u.id, display_name: n }, 'แก้ชื่อแล้ว')}
                    onView={() => { if (u.role === 'ADMIN') return; setViewAs(u.role); router.push(({ ICO: '/ico', ITL: '/itl', ITM: '/itm' } as const)[u.role]); }} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-mute">ไม่มีปุ่มลบผู้ใช้ — ใช้ "ปิดใช้งาน" แทน เพื่อให้ประวัติงานที่คนนั้นเคยทำยังสืบย้อนได้ครบ</p>
    </div>
  );
}

function UserRow({ u, isMe, busy, open, onToggle, onRole, onActive, onUnlink, onReset, onRename, onView }: {
  u: StaffRow; isMe: boolean; busy: boolean; open: boolean; onToggle: () => void; onRole: (r: Role) => void;
  onActive: () => void; onUnlink: () => void; onReset: () => void; onRename: (n: string) => Promise<boolean>; onView: () => void;
}) {
  const [name, setName] = useState(u.display_name);
  useEffect(() => { setName(u.display_name); }, [u.display_name]);
  return (
    <>
      <tr className={clsx(!u.is_active && 'opacity-60')}>
        <td className="px-4 py-2.5">
          <p className="font-medium text-ink">{u.display_name}{isMe && <span className="ml-1.5 text-xs font-normal text-mute">(คุณ)</span>}</p>
          <p className="text-xs text-mute">{u.email || '—'}</p>
        </td>
        <td className="px-3 py-2.5">
          {isMe ? <Badge tone="green">Admin</Badge> : (
            <select value={u.role} disabled={busy || !u.is_active} onChange={(e) => onRole(e.target.value as Role)} aria-label={`บทบาทของ ${u.display_name}`}
              className="rounded-lg border border-line-strong bg-surface-2 px-2 py-1 text-[13px] disabled:opacity-60">
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_SHORT[r]}</option>)}
            </select>
          )}
          {!u.is_active && <Badge tone="slate" className="ml-1.5">ปิดใช้งาน</Badge>}
        </td>
        <td className="px-3 py-2.5 text-[13px]">{u.line_name ? <span className="text-ink">{u.line_name}</span> : <span className="text-mute">ยังไม่ผูก</span>}</td>
        <td className="px-3 py-2.5 text-[13px] text-sub">{u.last_sign_in_at ? fmtDateTime(u.last_sign_in_at) : u.invited ? <Badge tone="amber">รอตั้งรหัสผ่าน</Badge> : '—'}</td>
        <td className="px-4 py-2.5 text-right"><Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={open}>{open ? 'ปิด' : 'จัดการ'}</Button></td>
      </tr>
      {open && (
        <tr className="bg-surface-2">
          <td colSpan={5} className="px-4 py-3">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="ชื่อที่แสดงในระบบ" className="w-64" hint="ชื่อนี้ใช้ในประวัติงานต่อจากนี้ ประวัติเก่าคงชื่อเดิม">
                <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9" />
              </Field>
              <Button size="sm" variant="secondary" disabled={busy || name.trim() === u.display_name || name.trim().length < 2} onClick={() => onRename(name.trim())}><Check className="size-4" />บันทึกชื่อ</Button>
              <span className="mx-1 hidden h-6 w-px bg-line sm:block" />
              {u.role !== 'ADMIN' && <Button size="sm" variant="secondary" onClick={onView}><Eye className="size-4" />ดูในมุมมอง {ROLE_SHORT[u.role]}</Button>}
              <Button size="sm" variant="secondary" disabled={busy || !u.is_active} onClick={onReset}><KeyRound className="size-4" />ส่งลิงก์ตั้งรหัสใหม่</Button>
              {u.line_name && <Button size="sm" variant="secondary" disabled={busy} onClick={onUnlink}><Link2Off className="size-4" />ยกเลิกผูก LINE</Button>}
              {!isMe && <Button size="sm" variant={u.is_active ? 'danger' : 'success'} disabled={busy} onClick={onActive}>{u.is_active ? <><X className="size-4" />ปิดใช้งาน</> : <><Check className="size-4" />เปิดใช้งาน</>}</Button>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function InviteForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ email: '', display_name: '', role: 'ICO' as Role });
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { const r = await api<{ note?: string }>('invite', f); toast.success(r.note ?? 'เพิ่มแล้ว'); onDone(); }
    catch (er) { toast.error(er instanceof Error ? er.message : 'เพิ่มไม่สำเร็จ'); }
    finally { setBusy(false); }
  }
  return (
    <Card>
      <form onSubmit={submit} className="space-y-3 p-5">
        <p className="text-sm text-sub">ระบบส่งอีเมลเชิญให้ผู้ใช้กดตั้งรหัสผ่านเอง · Admin ไม่ต้องรู้รหัสของใคร</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="อีเมล" required><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@nissei.co.th" /></Field>
          <Field label="ชื่อที่แสดงในระบบ" required><Input required value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} placeholder="เช่น นครินทร์" /></Field>
          <Field label="บทบาท" required>
            <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
          </Field>
        </div>
        <div className="flex gap-2"><Button type="submit" loading={busy}><Mail className="size-4" />ส่งอีเมลเชิญ</Button><Button variant="ghost" onClick={onCancel}>ยกเลิก</Button></div>
      </form>
    </Card>
  );
}

/* ───────────────────────────── สิทธิ์แต่ละบทบาท ───────────────────────────── */
const PORTAL_OF: Record<Role, string> = { ICO: '/ico', ITL: '/itl', ITM: '/itm', ADMIN: '/admin' };

function PermsTab() {
  const router = useRouter();
  const { setViewAs } = useSession();
  const pages: PermGroup = useMemo(() => ({
    title: 'หน้าเว็บที่เข้าได้ (เมนูด้านซ้าย)',
    rows: STAFF_NAV.filter((n) => !n.mockOnly).map((n) => ({
      label: n.label, page: n.href,
      cells: { ICO: n.roles.includes('ICO'), ITL: n.roles.includes('ITL'), ITM: n.roles.includes('ITM'), ADMIN: n.roles.includes('ADMIN') },
    })),
  }), []);
  const tryAs = (r: Role, page: string) => {
    setViewAs(r === 'ADMIN' ? null : r);
    router.push(page === '/ico' || page === '/itl' || page === '/itm' ? (r === 'ADMIN' ? page : PORTAL_OF[r]) : page);
  };
  return (
    <div className="space-y-4">
      <Card className="p-4 text-sm text-sub">
        ✓ = ทำได้ · ข้อความสีส้ม = ทำได้แบบมีเงื่อนไข · — = ไม่ได้ · กดชื่อบทบาทในแถวเพื่อเปิดหน้านั้นในมุมมองของบทบาทนั้น
        (ระหว่างดูในมุมมอง ปุ่มยังทำงานกับข้อมูลจริง ระบบจะถามยืนยันก่อนทุกครั้ง)
      </Card>
      {[pages, WORK_PERMS, BOT_PERMS, NOTIFY_PERMS].map((g) => <PermTable key={g.title} g={g} onTry={g.rows.some((r) => r.page) ? tryAs : undefined} />)}
      <p className="text-xs text-mute">ตารางนี้สรุปจากกฎในโค้ด (StaffShell, TicketModal, workflow, บอต) และ flow n8n · ถ้าแก้กฎที่ต้นทาง ให้แก้ src/lib/admin/permissions.ts ให้ตรงกันด้วย</p>
    </div>
  );
}

function PermTable({ g, onTry }: { g: PermGroup; onTry?: (r: Role, page: string) => void }) {
  return (
    <Card>
      <CardHeader title={g.title} subtitle={g.note} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-y border-line text-xs text-sub">
            <tr><th className="px-4 py-2 text-left font-medium">ฟังก์ชัน</th>{ROLES.map((r) => <th key={r} className="w-36 px-3 py-2 text-center font-medium">{ROLE_SHORT[r]}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {g.rows.map((row) => (
              <tr key={row.label}>
                <td className="px-4 py-2.5"><p className="text-ink">{row.label}</p>{row.hint && <p className="text-xs text-mute">{row.hint}</p>}</td>
                {ROLES.map((r) => <td key={r} className="px-3 py-2.5 text-center"><CellView c={row.cells[r]} onTry={onTry && row.page && row.cells[r] !== false ? () => onTry(r, row.page!) : undefined} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function CellView({ c, onTry }: { c: Cell; onTry?: () => void }) {
  const body = c === true ? <Check className="mx-auto size-4 text-ok" aria-label="ทำได้" />
    : c === false ? <span className="text-mute" aria-label="ไม่ได้">—</span>
    : <span className="text-xs text-[var(--warn-fg)]">{c}</span>;
  if (!onTry) return body;
  return <button type="button" onClick={onTry} title="เปิดดูในมุมมองนี้" className="w-full rounded-lg px-1 py-1 hover:bg-surface-3">{body}</button>;
}

/* ───────────────────────────── สุขภาพระบบ ───────────────────────────── */
interface Health {
  checks: { key: string; label: string; ok: boolean; text: string }[];
  linked: Record<Role, number>;
  last_ticket: { ticket_no: string; created_at: string } | null;
  notify_log_ready: boolean;
  notify_log: { id: number; ticket_no: string; event: string; ok: boolean; detail: string | null; created_at: string }[];
}

function HealthTab() {
  const [h, setH] = useState<Health | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try { setH(await api<Health>('health')); } catch (e) { setErr(e instanceof Error ? e.message : 'ตรวจไม่สำเร็จ'); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const fails = h?.notify_log.filter((l) => !l.ok).length ?? 0;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="การเชื่อมต่อ" subtitle="ตรวจจากเซิร์ฟเวอร์ Vercel ตอนกดตรวจ" action={<Button size="sm" variant="secondary" loading={busy} onClick={load}><RefreshCw className="size-4" />ตรวจอีกครั้ง</Button>} />
        {err ? <p className="px-5 pb-5 text-sm text-err">{err}</p> : !h ? <p className="px-5 pb-5 text-sm text-sub">กำลังตรวจ…</p> : (
          <ul className="divide-y divide-line border-t border-line">
            {h.checks.map((c) => (
              <li key={c.key} className="flex items-start gap-3 px-5 py-2.5 text-sm">
                <span className={clsx('mt-1.5 size-2.5 shrink-0 rounded-full', c.ok ? 'bg-ok' : 'bg-err')} aria-hidden />
                <span className="w-64 shrink-0 text-ink">{c.label}</span>
                <span className={clsx('min-w-0 flex-1 break-words', c.ok ? 'text-sub' : 'text-err')}>{c.text}</span>
              </li>
            ))}
            <li className="flex items-start gap-3 px-5 py-2.5 text-sm">
              <span className={clsx('mt-1.5 size-2.5 shrink-0 rounded-full', (['ICO', 'ITL', 'ITM'] as Role[]).every((r) => h.linked[r] > 0) ? 'bg-ok' : 'bg-warn')} aria-hidden />
              <span className="w-64 shrink-0 text-ink">ผูก LINE แล้ว (บัญชีที่เปิดใช้งาน)</span>
              <span className="text-sub">{ROLES.map((r) => `${ROLE_SHORT[r]} ${h.linked[r]}`).join('  ·  ')} {(['ICO', 'ITL', 'ITM'] as Role[]).some((r) => !h.linked[r]) && '— บทบาทที่ยังเป็น 0 จะได้การ์ดผ่าน LINE_TO ใน n8n แทน'}</span>
            </li>
            <li className="flex items-start gap-3 px-5 py-2.5 text-sm">
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-ok" aria-hidden />
              <span className="w-64 shrink-0 text-ink">ฐานข้อมูล · เคสล่าสุด</span>
              <span className="text-sub">{h.last_ticket ? `${h.last_ticket.ticket_no} · ${fmtDateTime(h.last_ticket.created_at)}` : 'ยังไม่มีเคส'}</span>
            </li>
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="ประวัติส่งแจ้งเตือนไป n8n (40 รายการล่าสุด)" subtitle={h?.notify_log_ready ? (fails ? `ล้มเหลว ${fails} รายการ — ดูช่องรายละเอียด` : 'ส่งสำเร็จทั้งหมด') : undefined} />
        {!h ? null : !h.notify_log_ready ? (
          <EmptyState title="ยังไม่ได้รัน migration 013" hint="รัน supabase/migrations/013_admin_center.sql ใน Supabase SQL Editor แล้วระบบจะเริ่มเก็บประวัติตั้งแต่ครั้งถัดไป" />
        ) : !h.notify_log.length ? <EmptyState title="ยังไม่มีประวัติ" hint="จะเริ่มเก็บเมื่อมีการกดดำเนินการในเคส" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-line text-left text-xs text-sub"><tr><th className="px-4 py-2 font-medium">เวลา</th><th className="px-3 py-2 font-medium">เคส</th><th className="px-3 py-2 font-medium">เหตุการณ์</th><th className="px-3 py-2 font-medium">ผล</th></tr></thead>
              <tbody className="divide-y divide-line">
                {h.notify_log.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 text-[13px] text-sub whitespace-nowrap">{fmtDateTime(l.created_at)}</td>
                    <td className="px-3 py-2"><Link href={`/ico?open=${l.ticket_no}`} className="text-brand-d hover:underline">{l.ticket_no}</Link></td>
                    <td className="px-3 py-2 text-[13px]">{l.event}</td>
                    <td className="px-3 py-2 text-[13px]">{l.ok ? <span className="text-sub">✓ {l.detail}</span> : <span className="text-err">✗ {l.detail}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-mute">"ส่งถึง n8n แล้ว" หมายถึงเว็บส่งสำเร็จ · ถ้าอีเมล/LINE ยังไม่ถึง ให้ดู Executions ใน n8n ต่อ</p>
    </div>
  );
}

/* ───────────────────────────── ประวัติที่ Admin ทำ ───────────────────────────── */
interface LogItem { id: number; ticket_no: string; step_name: string | null; status: string; action_by: string | null; comment: string | null; created_at: string }

function ActivityTab() {
  const [items, setItems] = useState<LogItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<{ items: LogItem[] }>('activity').then((r) => setItems(r.items)).catch((e) => setErr(e instanceof Error ? e.message : 'โหลดไม่สำเร็จ')); }, []);
  return (
    <Card>
      <CardHeader title="งานที่บัญชี Admin เป็นคนกด (200 รายการล่าสุด)" subtitle="ดึงจากประวัติงาน — ชื่อผู้กดตรงกับชื่อบัญชีที่เป็น Admin ตอนนี้" />
      {err ? <p className="px-5 pb-5 text-sm text-err">{err}</p> : !items ? <p className="px-5 pb-5 text-sm text-sub">กำลังโหลด…</p>
        : !items.length ? <EmptyState title="ยังไม่มีงานที่ Admin เป็นคนกด" hint="ถ้า Admin ทำแทนบทบาทอื่น รายการจะขึ้นที่นี่" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-line text-left text-xs text-sub"><tr><th className="px-4 py-2 font-medium">เวลา</th><th className="px-3 py-2 font-medium">เคส</th><th className="px-3 py-2 font-medium">ขั้น</th><th className="px-3 py-2 font-medium">ทำอะไร</th><th className="px-3 py-2 font-medium">โดย</th><th className="px-3 py-2 font-medium">หมายเหตุ</th></tr></thead>
              <tbody className="divide-y divide-line">
                {items.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 text-[13px] text-sub whitespace-nowrap">{fmtDateTime(l.created_at)}</td>
                    <td className="px-3 py-2"><Link href={`/ico?open=${l.ticket_no}`} className="text-brand-d hover:underline">{l.ticket_no}</Link></td>
                    <td className="px-3 py-2 text-[13px]">{l.step_name ? (STEP_LABEL[l.step_name] ?? l.step_name) : '—'}</td>
                    <td className="px-3 py-2 text-[13px]">{LOG_STATUS_TH[l.status] ?? l.status}</td>
                    <td className="px-3 py-2 text-[13px]">{l.action_by}</td>
                    <td className="max-w-md px-3 py-2 text-[13px] text-sub"><span className="line-clamp-2">{l.comment || '—'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  );
}

'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import clsx from 'clsx';
import { BarChart3, BookOpen, Eye, FileSpreadsheet, FlaskConical, LogOut, Menu, PenLine, Settings2, ShieldCheck, UserCog, Wrench, X } from 'lucide-react';
import type { Role } from '@/types';
import { ROLE_LABEL, ROLE_PORTAL } from '@/lib/constants';
import { useServices, useSession } from '@/hooks';
import { Avatar } from '@/components/ui/Avatar';
import { PageLoading } from '@/components/ui/Spinner';
import { Brand } from './Brand';
import { DemoBanner } from './DemoBanner';
import { NotifyBell } from './NotifyBell';
import { ThemeToggle } from './ThemeToggle';
import { MySignatureDialog, useMySignature } from '@/components/tickets/StaffSignature';
import { LineLinkButton } from './LineLink';

export interface NavItem { href: string; label: string; icon: React.ReactNode; roles: Role[]; mockOnly?: boolean }
/** แต่ละบทบาทเห็นเฉพาะหน้าของตัวเอง + Dashboard + สมุดงาน · ADMIN เห็นทุกหน้า
 *  (หน้าแต่ละหน้าตรวจสิทธิ์ซ้ำด้วย roles ของ StaffShell — ต้องแก้ให้ตรงกัน) */
export const STAFF_NAV: NavItem[] = [
  { href: '/ico', label: 'งาน ICO', icon: <Wrench />, roles: ['ICO', 'ADMIN'] },
  { href: '/itl', label: 'งาน ITL (ตรวจสอบ)', icon: <ShieldCheck />, roles: ['ITL', 'ADMIN'] },
  { href: '/itm', label: 'IT Manager (อนุมัติ)', icon: <UserCog />, roles: ['ITM', 'ADMIN'] },
  { href: '/dashboard', label: 'Dashboard', icon: <BarChart3 />, roles: ['ICO', 'ITL', 'ITM', 'ADMIN'] },
  { href: '/logbook', label: 'สมุดงาน', icon: <BookOpen />, roles: ['ICO', 'ITL', 'ITM', 'ADMIN'] },
  { href: '/reports', label: 'รายงาน / Export', icon: <FileSpreadsheet />, roles: ['ICO', 'ITL', 'ITM', 'ADMIN'] },
  { href: '/admin', label: 'ศูนย์ดูแลระบบ', icon: <Settings2 />, roles: ['ADMIN'] },
  { href: '/demo', label: 'ศูนย์ทดสอบ (Demo)', icon: <FlaskConical />, roles: ['ICO', 'ITL', 'ITM', 'ADMIN'], mockOnly: true },
];

/** โครงหน้าเจ้าหน้าที่ + Route guard (บทบาทเดียวกับ data-roles ของ protected-page.js เดิม) */
export function StaffShell({ roles, title, subtitle, actions, children, wide }: {
  roles: Role[]; title: string; subtitle?: string; actions?: React.ReactNode; children: React.ReactNode; wide?: boolean;
}) {
  const { user, realUser, viewAs, setViewAs, signOut } = useSession();
  const svc = useServices();
  const router = useRouter();
  const path = usePathname();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (user === undefined) return;
    // เก็บ query ไว้ด้วย (เช่น /itl?open=ICT-2611-142 จากลิงก์ใน LINE/อีเมล) เข้าสู่ระบบแล้วจะเปิดงานนั้นต่อทันที
    if (!user) router.replace(`/login?next=${encodeURIComponent(path + (typeof window !== 'undefined' ? window.location.search : ''))}`);
    else if (!roles.includes(user.role)) router.replace(ROLE_PORTAL[user.role]);
  }, [user, roles, router, path]);
  useEffect(() => { setMenu(false); }, [path]);

  if (!user || !roles.includes(user.role)) {
    return <div className="min-h-screen"><PageLoading label={user === undefined ? 'กำลังตรวจสอบสิทธิ์…' : 'กำลังนำทาง…'} /></div>;
  }
  const items = STAFF_NAV.filter((n) => n.roles.includes(user.role) && (!n.mockOnly || svc?.source === 'mock'));

  const sidebar = (
    <nav aria-label="เมนูหลัก" className="flex h-full flex-col">
      <div className="px-4 py-4"><Brand href={ROLE_PORTAL[user.role]} /></div>
      <ul className="flex-1 space-y-1 px-3 py-2">
        {items.map((n) => {
          const on = path === n.href || path.startsWith(n.href + '/');
          return (
            <li key={n.href}>
              <Link href={n.href} aria-current={on ? 'page' : undefined}
                className={clsx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition [&>svg]:size-[18px]',
                  on ? 'bg-brand-pale text-brand-d [&>svg]:text-brand' : 'text-sub hover:bg-surface-3 hover:text-ink')}>
                {n.icon}{n.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="m-3 border-t border-line pt-3">
        <div className="flex items-center gap-2.5">
          <Avatar name={user.display_name} className="bg-brand-pale text-brand-d" />
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink" data-testid="me-name">{user.display_name}</p><p className="truncate text-xs text-mute" data-testid="me-role">{ROLE_LABEL[user.role]}{viewAs ? ' · มุมมองของ Admin' : ''}</p></div>
        </div>
        <button onClick={async () => { await signOut(); router.replace('/login'); }} data-testid="logout"
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface py-2 text-sm text-sub transition hover:bg-surface-3 hover:text-ink"><LogOut className="size-4" />ออกจากระบบ</button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 border-r border-line bg-side lg:block">{sidebar}</aside>
      {menu && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMenu(false)} />
          <aside className="anim-slide absolute inset-y-0 left-0 w-72 border-r border-line bg-side">
            <button onClick={() => setMenu(false)} aria-label="ปิดเมนู" className="absolute top-4 right-3 rounded-lg p-1.5 text-sub"><X className="size-5" /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        {viewAs && (
          <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-[var(--warn-bg)] px-4 py-2 text-[13px] text-[var(--warn-fg)] sm:px-6" role="status" data-testid="view-as-banner">
            <Eye className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1"><b>กำลังดูในมุมมอง {ROLE_LABEL[viewAs]}</b> · เมนู หน้างาน และการแจ้งเตือนเป็นแบบที่บทบาทนี้เห็น · ปุ่มที่กดเป็นการทำงานกับข้อมูลจริง และบันทึกในชื่อ {user.display_name}</span>
            <button type="button" onClick={() => { setViewAs(null); router.push('/admin'); }} data-testid="view-as-exit"
              className="rounded-lg border border-current px-2.5 py-1 font-medium hover:brightness-95">กลับเป็น Admin</button>
          </div>
        )}
        <header className="no-print sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur sm:px-6">
          <button onClick={() => setMenu(true)} aria-label="เปิดเมนู" className="rounded-lg p-2 text-sub hover:bg-surface-3 lg:hidden"><Menu className="size-5" /></button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold text-ink">{title}</h1>
            {subtitle && <p className="truncate text-xs text-sub">{subtitle}</p>}
          </div>
          {actions}
          {realUser?.role === 'ADMIN' && <ViewAsSwitch value={viewAs} onChange={(r) => { setViewAs(r); router.push(r ? ROLE_PORTAL[r] : '/admin'); }} />}
          <LineLinkButton userId={user.id} />
          <SignatureButton userId={user.id} />
          <NotifyBell />
          <ThemeToggle />
        </header>
        <main className={clsx('mx-auto w-full flex-1 px-4 py-5 sm:px-6', wide ? 'max-w-[1500px]' : 'max-w-7xl')}>{children}</main>
      </div>
    </div>
  );
}

/** ปุ่ม "ลายเซ็นของฉัน" บนแถบบน — เพิ่ม/แก้ลายเซ็นได้โดยไม่ต้องเปิดงาน */
function SignatureButton({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const { url, loaded } = useMySignature(userId);
  const missing = loaded && !url;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="btn-my-signature"
        title={missing ? 'ยังไม่มีลายเซ็น — กดเพื่อเพิ่ม' : 'ลายเซ็นของฉัน'}
        className={clsx('inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition',
          missing ? 'bg-brand-pale text-brand-d hover:brightness-95' : 'text-sub hover:bg-surface-3 hover:text-ink')}>
        <PenLine className="size-4" aria-hidden />
        <span className="hidden sm:inline">{missing ? 'เพิ่มลายเซ็น' : 'ลายเซ็นของฉัน'}</span>
      </button>
      <MySignatureDialog userId={userId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** ADMIN: เลือกดูหน้าเว็บในมุมมองของบทบาทอื่น */
function ViewAsSwitch({ value, onChange }: { value: Role | null; onChange: (r: Role | null) => void }) {
  return (
    <label className={clsx('inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium',
      value ? 'bg-[var(--warn-bg)] text-[var(--warn-fg)]' : 'text-sub hover:bg-surface-3')} title="ดูในมุมมองของบทบาทอื่น">
      <Eye className="size-4" aria-hidden />
      <span className="sr-only">ดูในมุมมอง</span>
      <select value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as Role | null)} data-testid="view-as"
        className="cursor-pointer bg-transparent pr-1 outline-none">
        <option value="">มุมมอง Admin</option>
        <option value="ICO">มุมมอง ICO</option>
        <option value="ITL">มุมมอง ITL</option>
        <option value="ITM">มุมมอง IT Manager</option>
      </select>
    </label>
  );
}

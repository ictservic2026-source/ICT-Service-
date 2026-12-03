'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, LogIn } from 'lucide-react';
import { AuthShell } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input } from '@/components/ui/Field';
import { getLastLoginEmail, getRememberLogin, setLastLoginEmail, setRememberLogin } from '@/lib/supabase/client';
import { ROLE_LABEL, ROLE_PORTAL } from '@/lib/constants';
import { DEMO_PASSWORD } from '@/lib/mock/users';
import { useServices, useSession } from '@/hooks';
import { useAppCtx } from '@/components/providers/AppProvider';

/** กัน open-redirect: อนุญาตเฉพาะ path ภายในเว็บ */
function safeNext(n: string | null) { return n && n.startsWith('/') && !n.startsWith('//') ? n : null; }

function LoginForm() {
  const svc = useServices();
  const { user, setUser } = useSession();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [remember, setRemember] = useState(true);
  /** หลังล็อกอินสำเร็จ: โหลดข้อมูลงานให้เสร็จบนหน้านี้ก่อน แล้วค่อยเข้าหน้างาน (เข้าไปเห็นรายการทันที ไม่เจอจอว่าง/ข้อความแดง) */
  const [preparing, setPreparing] = useState(false);
  const [prepFailed, setPrepFailed] = useState(false);
  const { snapshot, snapshotError, ensureSnapshot, refresh } = useAppCtx();

  // เติมอีเมลล่าสุดและตัวเลือกจดจำที่เคยเลือกไว้ (อ่านหลัง mount กัน hydration ไม่ตรง)
  useEffect(() => { setRemember(getRememberLogin()); const em = getLastLoginEmail(); if (em) setEmail((p) => p || em); }, []);

  // เปิดหน้านี้ทั้งที่ล็อกอินอยู่แล้ว → เข้าหน้างานเลย
  useEffect(() => { if (user && !preparing && !busy) router.replace(next || ROLE_PORTAL[user.role]); }, [user, next, router, preparing, busy]);

  // รอข้อมูลงานพร้อม → เข้าหน้างาน · โหลดไม่สำเร็จ → แจ้งบนหน้านี้ ให้ลองใหม่หรือเข้าไปก่อนก็ได้
  useEffect(() => {
    if (!preparing || !user) return;
    if (snapshot) { router.replace(next || ROLE_PORTAL[user.role]); return; }
    if (snapshotError) { setPrepFailed(true); setMsg(`เข้าสู่ระบบแล้ว แต่โหลดข้อมูลงานไม่สำเร็จ: ${snapshotError}`); }
  }, [preparing, user, snapshot, snapshotError, next, router]);
  // กันค้าง: เกิน 20 วินาทียังไม่เสร็จ เข้าหน้างานไปก่อน (หน้างานโหลดต่อเอง)
  useEffect(() => {
    if (!preparing || !user) return;
    const t = window.setTimeout(() => router.replace(next || ROLE_PORTAL[user.role]), 20000);
    return () => window.clearTimeout(t);
  }, [preparing, user, next, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!svc) return;
    setMsg(''); setBusy(true);
    setRememberLogin(remember);
    try {
      const u = await svc.auth.signIn(email.trim(), pw);
      setLastLoginEmail(remember ? email.trim() : null);
      setPreparing(true);
      setUser(u);
      ensureSnapshot();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบได้');
      setBusy(false);
    }
  }
  async function quick(em: string) {
    if (!svc) return;
    setBusy(true);
    try { const u = await svc.auth.signIn(em, DEMO_PASSWORD); setPreparing(true); setUser(u); ensureSnapshot(); } catch (err) { setMsg(String(err)); setBusy(false); }
  }

  return (
    <AuthShell title="เข้าสู่ระบบเจ้าหน้าที่ IT" subtitle="สำหรับ ICO · ITL · IT Manager"
      footer={<Link href="/" className="hover:text-white">← กลับหน้าแรก</Link>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="อีเมล" htmlFor="email"><Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@nissei.co.th" required /></Field>
        <Field label="รหัสผ่าน" htmlFor="password">
          <div className="relative">
            <Input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required className="pr-11" />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} className="absolute top-1/2 right-3 -translate-y-1/2 text-mute hover:text-ink">{show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</button>
          </div>
        </Field>
        <Checkbox label={<>จดจำการเข้าสู่ระบบในเครื่องนี้<span className="block text-xs text-sub">ไม่ต้องเข้าใหม่ทุกครั้ง · ถ้าใช้คอมร่วมกับคนอื่น ไม่ควรเลือก</span></>}
          checked={remember} onChange={(e) => setRemember(e.target.checked)} data-testid="remember-login" />
        {msg && <p role="alert" data-testid="login-error" className="rounded-lg bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-fg)]">{msg}</p>}
        {prepFailed && user ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" block size="lg" variant="secondary" onClick={() => { setMsg(''); setPrepFailed(false); void refresh(); }}>ลองอีกครั้ง</Button>
            <Button type="button" block size="lg" onClick={() => router.replace(next || ROLE_PORTAL[user.role])}>เข้าหน้างานเลย</Button>
          </div>
        ) : (
          <Button type="submit" block size="lg" loading={busy} disabled={!svc} data-testid="login-submit">
            {!busy && <LogIn className="size-5" />}{preparing ? 'กำลังเตรียมข้อมูลงาน…' : busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
          </Button>
        )}
        <p className="text-center text-sm"><Link href="/forgot-password" className="text-brand-d hover:underline">ลืมรหัสผ่าน?</Link></p>
      </form>
      {svc?.source === 'mock' && (
        <div className="mt-6 border-t border-line pt-4" data-testid="quick-login">
          <p className="mb-2 text-xs font-medium text-sub">โหมดทดลอง — เข้าสู่ระบบด่วน (รหัสผ่าน {DEMO_PASSWORD})</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {svc.auth.demoAccounts?.().map((a) => (
              <button key={a.id} type="button" disabled={busy} onClick={() => quick(a.email)} data-testid={`quick-${a.email.split('@')[0]}`}
                className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-left text-sm transition hover:border-brand hover:bg-brand-pale disabled:opacity-50">
                <span className="block font-medium">{a.display_name}</span><span className="text-xs text-sub">{ROLE_LABEL[a.role]} · {a.email}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}

/** useSearchParams() ต้องอยู่ใน <Suspense> ไม่เช่นนั้น next build จะล้มตอน prerender หน้า /login */
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

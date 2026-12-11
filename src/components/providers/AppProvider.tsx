'use client';
/**
 * AppProvider — จุดเดียวที่ประกอบ Services (Repository / Auth / Actions / Automation), Session, Theme, Toast, Confirm และ Snapshot store
 * หน้าทุกหน้าใช้ผ่าน hooks ใน src/hooks (useServices, useSession, useSnapshot, useToast, useConfirm, useTheme)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabase } from '@/lib/supabase/client';
import type { Profile, Role } from '@/types';
import { getAutomation, type AutomationService } from '@/lib/automation';
import { configProblem, dataSource, getActions, getAuth, getRepository, type DataSource } from '@/lib/services';
import type { AuthService, Repository, Snapshot } from '@/lib/services/repository';
import type { TicketActions } from '@/lib/services/ticketActions';
import { ToastViewport, type ToastItem } from '@/components/ui/Toast';
import { ConfirmDialog, type ConfirmOptions } from '@/components/ui/ConfirmDialog';

export interface Services {
  repo: Repository;
  auth: AuthService;
  actions: TicketActions;
  automation: AutomationService;
  source: DataSource;
}

interface Ctx {
  services: Services | null;
  /** ผู้ใช้ที่หน้าเว็บใช้แสดงผล — ถ้า ADMIN เลือก "ดูในมุมมอง" บทบาทจะเป็นบทบาทนั้น (สิทธิ์จริงในฐานข้อมูลยังเป็น ADMIN) */
  user: Profile | null | undefined; // undefined = กำลังตรวจสอบ session
  /** บัญชีจริงที่ล็อกอิน (ไม่ถูกแทนด้วยมุมมอง) — ใช้ตรวจสิทธิ์หน้า Admin */
  realUser: Profile | null | undefined;
  setUser: (u: Profile | null) => void;
  /** ADMIN เท่านั้น: ดูหน้าเว็บในมุมมองบทบาทอื่น (null = มุมมอง Admin ปกติ) */
  viewAs: Role | null;
  setViewAs: (r: Role | null) => void;
  snapshot: Snapshot | null;
  snapshotError: string | null;
  loadingSnapshot: boolean;
  ensureSnapshot: () => void;
  refresh: () => Promise<void>;
  dark: boolean;
  toggleTheme: () => void;
  toasts: ToastItem[];
  pushToast: (kind: ToastItem['kind'], text: string) => void;
  confirm: (o: ConfirmOptions) => Promise<boolean>;
}

const VIEW_AS_KEY = 'ict-view-as';
const AppCtx = createContext<Ctx | null>(null);
export function useAppCtx(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider missing');
  return c;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [services, setServices] = useState<Services | null>(null);
  const [user, setUser] = useState<Profile | null | undefined>(undefined);
  const [viewAsRaw, setViewAsRaw] = useState<Role | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [loadingSnapshot, setLoading] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const wanted = useRef(false);
  const userRef = useRef<Profile | null | undefined>(undefined);
  const authWait = useRef(0);
  const seq = useRef(0);

  // สร้าง services ฝั่ง client เท่านั้น (Mock ใช้ localStorage)
  useEffect(() => {
    const problem = configProblem();
    if (problem) { setConfigError(problem); setUser(null); return; }
    const s: Services = { repo: getRepository(), auth: getAuth(), actions: getActions(), automation: getAutomation(), source: dataSource() };
    setServices(s);
    setDark(document.documentElement.classList.contains('dark'));
    s.auth.getSession().then(setUser).catch(() => setUser(null));
  }, []);

  const errRef = useRef(false);
  const snapRef = useRef<Snapshot | null>(null);
  const inflight = useRef(false);

  /** โหลด snapshot. ครั้งแรกแสดง loading; รอบหลัง (กลับเข้าแท็บ/ทุก 30 วิ/กดรีเฟรช) อัปเดตเงียบๆ ไม่ล้างหน้าจอ
   *  และไม่ set state ถ้าข้อมูลไม่เปลี่ยน เพื่อไม่ให้หน้า re-render/กะพริบโดยไม่จำเป็น */
  const refresh = useCallback(async () => {
    if (!services) return;
    // ยังไม่ได้ล็อกอิน (เช่น อยู่หน้าเข้าสู่ระบบ แต่ตัวจับเวลา 30 วิ ยังทำงาน) → ไม่โหลด
    // เดิมโหลดทั้งที่ไม่มีการล็อกอิน ได้ "permission denied" ค้างไว้ แล้วโผล่ทันทีหลังล็อกอินเข้าหน้างาน
    if (services.source === 'supabase' && !userRef.current) return;
    const my = ++seq.current;
    const first = !snapRef.current;
    inflight.current = true;
    if (first) setLoading(true);
    try {
      let snap: Snapshot | null = null;
      let lastErr: unknown = null;
      let hasSession = true;
      // เปิดจากลิงก์อีเมล/แท็บใหม่/แท็บค้างนาน: คำขอแรกอาจออกไปก่อนการล็อกอินพร้อม (token หมดอายุ/กำลังต่ออายุ)
      // → ฐานข้อมูลตอบ "permission denied" — รอ session ให้พร้อมแล้วลองใหม่เงียบๆ (สูงสุด 4 ครั้ง ~6 วิ) ก่อนแจ้ง error
      for (let attempt = 0; attempt < 4 && !snap; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 500 * attempt));
          if (services.source === 'supabase') {
            try {
              const { data } = await getSupabase().auth.getSession();
              hasSession = !!data.session;
              if (data.session && (data.session.expires_at ?? 0) * 1000 < Date.now() + 30_000) await getSupabase().auth.refreshSession();
            } catch { /* ignore */ }
          }
        } else if (services.source === 'supabase') {
          try { await getSupabase().auth.getSession(); } catch { /* ignore */ }
        }
        if (my !== seq.current) return;
        try { snap = await services.repo.snapshot(); } catch (e) {
          lastErr = e;
          console.warn(`[snapshot] โหลดไม่สำเร็จ ครั้งที่ ${attempt + 1}`, { hasSession, error: e instanceof Error ? e.message : e });
        }
      }
      if (!snap && services.source === 'supabase' && !hasSession) {
        // การล็อกอินหมดอายุจริง (ต่ออายุไม่ได้) → กลับหน้าเข้าสู่ระบบ (StaffShell พากลับหน้าเดิมหลังล็อกอิน) แทนการค้างข้อความแดง
        if (my === seq.current) { setUser(null); }
        return;
      }
      if (!snap) throw lastErr;
      if (my !== seq.current) return; // มี refresh ใหม่กว่า — ทิ้งผลรอบนี้
      services.actions.wsMaster = snap.workStatus;
      const prev = snapRef.current;
      if (!prev || JSON.stringify(prev) !== JSON.stringify(snap)) { snapRef.current = snap; setSnapshot(snap); }
      errRef.current = false; setSnapshotError(null); authWait.current = 0;
    } catch (e) {
      if (my !== seq.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      // ล็อกอินยังไม่พร้อม (token หมดอายุระหว่างพักเครื่อง/เน็ตเพิ่งกลับมา) → ไม่ขึ้นตัวแดง ลองใหม่ทุก 5 วิ ไม่เกิน 1 นาที
      if (/permission denied|JWT|401/i.test(msg) && authWait.current < 12) {
        authWait.current++;
        window.setTimeout(() => { if (wanted.current) void refresh(); }, 5000);
        return;
      }
      errRef.current = true; setSnapshotError(msg);
    } finally {
      if (my === seq.current) { inflight.current = false; setLoading(false); }
    }
  }, [services]);

  // ติดตามสถานะล็อกอินของ Supabase:
  //  - ต่ออายุ token / ล็อกอินใหม่ แล้วเคยโหลดไม่สำเร็จ → โหลดใหม่ทันที (ไม่ต้องรอรอบ 30 วิ)
  //  - session หลุด (เช่น ล็อกเอาต์จากอีกแท็บ) → กลับหน้าเข้าสู่ระบบ แทนการค้างข้อความ "permission denied"
  useEffect(() => {
    if (!services || services.source !== 'supabase') return;
    const { data } = getSupabase().auth.onAuthStateChange((ev) => {
      if (ev === 'SIGNED_OUT') { setUser(null); return; }
      if ((ev === 'TOKEN_REFRESHED' || ev === 'SIGNED_IN') && errRef.current && wanted.current) { errRef.current = false; void refresh(); }
    });
    return () => data.subscription.unsubscribe();
  }, [services, refresh]);

  // เปลี่ยนผู้ใช้ (ล็อกอิน / ล็อกเอาต์) → ล้างผลเก่า: error ที่ค้างจากตอนยังไม่ล็อกอิน และข้อมูลของบัญชีก่อนหน้า
  const userId = user ? user.id : user;
  useEffect(() => {
    userRef.current = user;
    errRef.current = false;
    setSnapshotError(null);
    if (user === null) { seq.current++; snapRef.current = null; setSnapshot(null); inflight.current = false; setLoading(false); }
    else if (user && wanted.current) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // เรียกซ้ำได้โดยไม่วนลูป: ไม่โหลดซ้ำถ้ามี snapshot แล้ว / กำลังโหลด / เพิ่งโหลดล้มเหลว (ให้กดรีเฟรชเองแทน)
  const ensureSnapshot = useCallback(() => {
    wanted.current = true;
    if (services && !snapRef.current && !inflight.current && !errRef.current) void refresh();
  }, [services, refresh]);

  // รีเฟรชเมื่อกลับมาที่แท็บ / เมื่อแท็บอื่นแก้ localStorage (Mock) / ทุก 30 วิ (ใช้กับ Supabase)
  useEffect(() => {
    if (!services) return;
    const onVis = () => { if (document.visibilityState === 'visible' && wanted.current) void refresh(); };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'ict-mock-db-v1' && wanted.current) { location.reload(); }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('storage', onStorage);
    const iv = services.source === 'supabase' ? window.setInterval(() => { if (wanted.current && document.visibilityState === 'visible') void refresh(); }, 30000) : 0;
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('storage', onStorage);
      if (iv) clearInterval(iv);
    };
  }, [services, refresh]);

  const toggleTheme = useCallback(() => {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    try { localStorage.setItem('ict-theme', next ? 'dark' : 'light'); } catch { /* ignore */ }
    setDark(next);
  }, []);

  const pushToast = useCallback((kind: ToastItem['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ ...o, resolve })), []);

  // ── ดูในมุมมองบทบาท (ADMIN) — จำไว้ในแท็บนี้ (sessionStorage) ปิดแท็บแล้วกลับเป็น Admin ──
  useEffect(() => {
    try { const v = sessionStorage.getItem(VIEW_AS_KEY); if (v === 'ICO' || v === 'ITL' || v === 'ITM') setViewAsRaw(v); } catch { /* ignore */ }
  }, []);
  const setViewAs = useCallback((r: Role | null) => {
    const v = r && r !== 'ADMIN' ? r : null;
    try { if (v) sessionStorage.setItem(VIEW_AS_KEY, v); else sessionStorage.removeItem(VIEW_AS_KEY); } catch { /* ignore */ }
    setViewAsRaw(v);
  }, []);
  const viewAs = user && user.role === 'ADMIN' ? viewAsRaw : null;
  const shownUser = useMemo(() => (user && viewAs ? { ...user, role: viewAs } : user), [user, viewAs]);

  const value = useMemo<Ctx>(() => ({
    services, user: shownUser, realUser: user, setUser, viewAs, setViewAs, snapshot, snapshotError, loadingSnapshot, ensureSnapshot, refresh, dark, toggleTheme, toasts, pushToast, confirm,
  }), [services, shownUser, user, viewAs, setViewAs, snapshot, snapshotError, loadingSnapshot, ensureSnapshot, refresh, dark, toggleTheme, toasts, pushToast, confirm]);

  if (configError) return <ConfigErrorScreen message={configError} />;
  return (
    <AppCtx.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onClose={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      {confirmState && (
        <ConfirmDialog
          {...confirmState}
          onResult={(v) => { confirmState.resolve(v); setConfirmState(null); }}
        />
      )}
    </AppCtx.Provider>
  );
}

/** แสดงเมื่อยังไม่ได้ตั้งค่าเชื่อม Supabase — ไม่แอบใช้ข้อมูลจำลอง */
function ConfigErrorScreen({ message }: { message: string }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6 py-10" data-testid="config-error">
      <h1 className="text-xl font-semibold text-ink">ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase</h1>
      <p className="text-sm text-sub">{message}</p>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink">
        <li>คัดลอกไฟล์ <code className="rounded bg-surface-3 px-1.5 py-0.5">.env.example</code> เป็น <code className="rounded bg-surface-3 px-1.5 py-0.5">.env.local</code></li>
        <li>ใส่ <b>Project URL</b> และ <b>anon public key</b> จาก Supabase → Project Settings → API (ห้ามใช้ service_role key)</li>
        <li>รัน <code className="rounded bg-surface-3 px-1.5 py-0.5">npm run check:db</code> เพื่อตรวจว่าตารางและสิทธิ์พร้อมใช้งาน</li>
        <li>เริ่มระบบใหม่ด้วย <code className="rounded bg-surface-3 px-1.5 py-0.5">npm run dev</code></li>
      </ol>
    </main>
  );
}

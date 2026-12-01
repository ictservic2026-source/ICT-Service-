/**
 * Supabase browser client (ใช้เฉพาะ anon key — ห้ามใส่ service_role key ในฝั่ง Client เด็ดขาด)
 * อ่านค่าจาก NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

export function isSupabaseConfigured() {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('ยังไม่ได้ตั้งค่า NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY (ดู .env.example)');
  client = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: rememberStorage } });
  return client;
}

export const STORAGE_BUCKET = 'ticket-files';

/* ─────────────── จดจำการเข้าสู่ระบบ ───────────────
 * เลือก "จดจำในเครื่องนี้" (ค่าเริ่มต้น) → เก็บ session ใน localStorage: ปิดเบราว์เซอร์แล้วเปิดใหม่ยังเข้าระบบอยู่
 *   (Supabase ต่ออายุ token ให้อัตโนมัติ จนกว่าจะกดออกจากระบบ หรือหมดอายุตามที่ตั้งใน Supabase › Auth › Sessions)
 * ไม่เลือก (เช่น คอมที่ใช้ร่วมกัน) → เก็บใน sessionStorage: ปิดแท็บ/เบราว์เซอร์แล้วต้องเข้าใหม่
 * ระบบไม่เก็บรหัสผ่านเอง — การจำรหัสผ่านให้ใช้ตัวจัดการรหัสผ่านของเบราว์เซอร์ (ฟอร์มตั้ง autocomplete ไว้แล้ว)
 */
const REMEMBER_KEY = 'ict-remember-login';
const LAST_EMAIL_KEY = 'ict-last-login-email';
function safe<T>(fn: () => T, d: T): T { try { return fn(); } catch { return d; } }
const hasWindow = () => typeof window !== 'undefined';

export function getRememberLogin(): boolean {
  return safe(() => (hasWindow() ? localStorage.getItem(REMEMBER_KEY) !== '0' : true), true);
}
export function setRememberLogin(on: boolean) {
  safe(() => { if (hasWindow()) localStorage.setItem(REMEMBER_KEY, on ? '1' : '0'); }, undefined);
}
export function getLastLoginEmail(): string {
  return safe(() => (hasWindow() ? localStorage.getItem(LAST_EMAIL_KEY) || '' : ''), '');
}
export function setLastLoginEmail(email: string | null) {
  safe(() => { if (!hasWindow()) return; if (email) localStorage.setItem(LAST_EMAIL_KEY, email); else localStorage.removeItem(LAST_EMAIL_KEY); }, undefined);
}

/** storage ของ Supabase Auth: อ่านได้ทั้งสองที่ เขียนลงที่เดียวตามตัวเลือกจดจำ */
const rememberStorage = {
  getItem: (k: string) => safe(() => (hasWindow() ? localStorage.getItem(k) ?? sessionStorage.getItem(k) : null), null),
  setItem: (k: string, v: string) => safe(() => {
    if (!hasWindow()) return;
    if (getRememberLogin()) { localStorage.setItem(k, v); sessionStorage.removeItem(k); }
    else { sessionStorage.setItem(k, v); localStorage.removeItem(k); }
  }, undefined),
  removeItem: (k: string) => safe(() => { if (hasWindow()) { localStorage.removeItem(k); sessionStorage.removeItem(k); } }, undefined),
};

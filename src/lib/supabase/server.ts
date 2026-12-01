/**
 * Supabase client ฝั่งเซิร์ฟเวอร์ (Route Handler บน Vercel เท่านั้น) — ใช้ service_role key
 * ห้าม import ไฟล์นี้จาก component ฝั่ง client เด็ดขาด: key นี้ข้าม RLS ได้ทั้งหมด
 * ตั้งค่าใน Vercel → Settings → Environment Variables: SUPABASE_SERVICE_ROLE_KEY (ไม่มี NEXT_PUBLIC_ นำหน้า)
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let admin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (admin) return admin;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('ยังไม่ได้ตั้งค่า NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ฝั่งเซิร์ฟเวอร์');
  admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

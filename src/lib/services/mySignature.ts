import { getSupabase } from '@/lib/supabase/client';
import { dataSource, getRepository } from './index';

/**
 * ลายเซ็นประจำตัวเจ้าหน้าที่ (ICO / ITL / IT Manager) — เซ็นครั้งเดียว ใช้ซ้ำทุกงาน
 * Supabase: ไฟล์ PNG ใน ticket-files/signatures/ + profiles.signature_url (ตั้งผ่าน RPC set_my_signature — migration 010)
 * Mock: เก็บ data URL ใน localStorage ของเครื่องนี้
 */
const MOCK_KEY = 'ict-my-signature-v1';
const NEED_MIGRATION = 'ฐานข้อมูลยังไม่รองรับลายเซ็นเจ้าหน้าที่ — รันไฟล์ supabase/migrations/010_staff_signatures.sql ก่อน';

const clean = (u: string) => u.split('#')[0];
function mockMap(): Record<string, string> { try { return JSON.parse(localStorage.getItem(MOCK_KEY) || '{}'); } catch { return {}; } }
function mockSet(id: string, url: string | null) {
  const m = mockMap(); if (url) m[id] = url; else delete m[id];
  try { localStorage.setItem(MOCK_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
const isMissing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42703' || e.code === 'PGRST202' || /signature_url|set_my_signature/.test(e.message || ''));

export async function getMySignature(userId: string): Promise<string | null> {
  if (!userId) return null;
  if (dataSource() === 'mock') return mockMap()[userId] ?? null;
  const { data, error } = await getSupabase().from('profiles').select('signature_url').eq('id', userId).maybeSingle();
  if (error) { if (isMissing(error)) return null; throw new Error(error.message); }
  return (data as { signature_url?: string | null } | null)?.signature_url ?? null;
}

export async function saveMySignature(userId: string, png: Blob): Promise<string> {
  const file = new File([png], `staff-${userId.slice(0, 8)}-${Date.now()}.png`, { type: 'image/png' });
  const url = clean(await getRepository().uploadFile(file, 'signatures'));
  if (dataSource() === 'mock') { mockSet(userId, url); return url; }
  const { error } = await getSupabase().rpc('set_my_signature', { p_url: url });
  if (error) throw new Error(isMissing(error) ? NEED_MIGRATION : error.message);
  return url;
}

export async function clearMySignature(userId: string): Promise<void> {
  if (dataSource() === 'mock') { mockSet(userId, null); return; }
  const { error } = await getSupabase().rpc('set_my_signature', { p_url: null });
  if (error) throw new Error(isMissing(error) ? NEED_MIGRATION : error.message);
}

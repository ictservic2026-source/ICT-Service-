import { getSupabase } from '@/lib/supabase/client';
import { dataSource } from './index';

/**
 * ผูกบัญชี LINE ของเจ้าหน้าที่กับแชตบอต (migration 011)
 * เว็บสร้างรหัส 6 หลัก → ผู้ใช้พิมพ์รหัสในแชต LINE OA → บอตผูกบัญชีให้
 * Mock: จำลองใน localStorage (กด "จำลองว่าเชื่อมแล้ว" ได้ในหน้าต่าง)
 */
export interface LineLinkInfo { line_name: string | null; linked_at: string }
const MOCK_KEY = 'ict-mock-line-link-v1';
const NEED_MIGRATION = 'ฐานข้อมูลยังไม่รองรับการเชื่อม LINE — รันไฟล์ supabase/migrations/011_line_bot.sql ก่อน';
const missing = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || e.code === '42883' || /line_link|staff_line/.test(e.message || '');

function mockGet(): Record<string, LineLinkInfo> { try { return JSON.parse(localStorage.getItem(MOCK_KEY) || '{}'); } catch { return {}; } }
function mockSet(m: Record<string, LineLinkInfo>) { try { localStorage.setItem(MOCK_KEY, JSON.stringify(m)); } catch { /* ignore */ } }

export async function getLineLink(userId: string): Promise<LineLinkInfo | null> {
  if (dataSource() === 'mock') return mockGet()[userId] ?? null;
  const { data, error } = await getSupabase().rpc('my_line_link');
  if (error) { if (missing(error)) return null; throw new Error(error.message); }
  return (data as LineLinkInfo | null) ?? null;
}

export async function createLineLinkCode(): Promise<{ code: string; expires_at: string }> {
  if (dataSource() === 'mock') {
    return { code: String(Math.floor(100000 + Math.random() * 900000)), expires_at: new Date(Date.now() + 10 * 60_000).toISOString() };
  }
  const { data, error } = await getSupabase().rpc('create_line_link_code');
  if (error) throw new Error(missing(error) ? NEED_MIGRATION : error.message);
  return data as { code: string; expires_at: string };
}

export async function unlinkLine(userId: string): Promise<void> {
  if (dataSource() === 'mock') { const m = mockGet(); delete m[userId]; mockSet(m); return; }
  const { error } = await getSupabase().rpc('unlink_my_line');
  if (error) throw new Error(missing(error) ? NEED_MIGRATION : error.message);
}

/** Mock เท่านั้น: จำลองว่าผู้ใช้พิมพ์รหัสในแชตแล้ว */
export function mockConfirmLineLink(userId: string) {
  const m = mockGet(); m[userId] = { line_name: null, linked_at: new Date().toISOString() }; mockSet(m);
}

/** ลิงก์เพิ่มเพื่อน LINE OA (ตั้งใน .env: NEXT_PUBLIC_LINE_OA_URL เช่น https://line.me/R/ti/p/@123abcd) */
export const LINE_OA_URL = process.env.NEXT_PUBLIC_LINE_OA_URL || '';

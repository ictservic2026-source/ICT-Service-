/**
 * BotStore บน Supabase (service_role — ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น) ตาราง migration 011
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Role } from '@/types';
import type { BotStore, Pending, StaffUser } from './core';

const TTL_MS = 10 * 60 * 1000;
type ProfileRow = { id: string; display_name: string | null; role: Role; is_active: boolean | null; signature_url?: string | null };

function toStaff(p: ProfileRow | null | undefined): StaffUser | null {
  if (!p || p.is_active === false || !['ICO', 'ITL', 'ITM', 'ADMIN'].includes(p.role)) return null;
  return { id: p.id, display_name: p.display_name || p.role, role: p.role, signature_url: p.signature_url ?? null };
}
function must<T>(r: { data: T; error: { message: string } | null }, ctx: string): T {
  if (r.error) throw new Error(`${ctx}: ${r.error.message}`);
  return r.data;
}

export class SupabaseBotStore implements BotStore {
  constructor(private sb: SupabaseClient) {}

  private async profile(id: string): Promise<StaffUser | null> {
    // select('*') — ใช้ได้ทั้งก่อน/หลังรัน migration 010 (signature_url)
    const p = must(await this.sb.from('profiles').select('*').eq('id', id).maybeSingle(), 'โหลดโปรไฟล์') as ProfileRow | null;
    return toStaff(p);
  }

  async findStaff(lineUserId: string) {
    const r = must(await this.sb.from('staff_line').select('user_id').eq('line_user_id', lineUserId).maybeSingle(), 'ค้นหาบัญชี LINE') as { user_id: string } | null;
    return r ? this.profile(r.user_id) : null;
  }

  async consumeLinkCode(code: string, lineUserId: string) {
    const row = must(await this.sb.from('line_link_codes').select('user_id, expires_at').eq('code', code).maybeSingle(), 'ตรวจรหัส') as { user_id: string; expires_at: string } | null;
    if (!row || new Date(row.expires_at).getTime() < Date.now()) return null;
    const staff = await this.profile(row.user_id);
    if (!staff) return null;
    // 1 คน : 1 LINE — ล้างการผูกเดิมทั้งของคนนี้และของ LINE นี้
    must(await this.sb.from('staff_line').delete().or(`user_id.eq.${row.user_id},line_user_id.eq.${lineUserId}`), 'ล้างการผูกเดิม');
    must(await this.sb.from('staff_line').insert({ user_id: row.user_id, line_user_id: lineUserId }), 'ผูกบัญชี');
    must(await this.sb.from('line_link_codes').delete().eq('user_id', row.user_id), 'ลบรหัส');
    return staff;
  }

  async unlink(lineUserId: string) {
    must(await this.sb.from('staff_line').delete().eq('line_user_id', lineUserId), 'ยกเลิกการผูก');
    await this.clearPending(lineUserId);
  }

  async getPending(lineUserId: string): Promise<Pending | null> {
    const r = must(await this.sb.from('bot_pending').select('kind, payload, expires_at').eq('line_user_id', lineUserId).maybeSingle(), 'โหลดรายการค้าง') as
      { kind: Pending['kind']; payload: Pending['payload']; expires_at: string } | null;
    if (!r || new Date(r.expires_at).getTime() < Date.now()) return null;
    return { kind: r.kind, payload: r.payload };
  }
  async setPending(lineUserId: string, p: Pending) {
    must(await this.sb.from('bot_pending').upsert({
      line_user_id: lineUserId, kind: p.kind, payload: p.payload, expires_at: new Date(Date.now() + TTL_MS).toISOString(),
    }), 'บันทึกรายการค้าง');
  }
  async clearPending(lineUserId: string) {
    must(await this.sb.from('bot_pending').delete().eq('line_user_id', lineUserId), 'ล้างรายการค้าง');
  }

  /** เจ้าหน้าที่ที่ผูก LINE แล้วทั้งหมด (active) */
  /** ความจำโหมดเลขา (ตาราง bot_chat) — ถ้ายังไม่ได้รัน migration 012 จะคืนว่าง/ข้ามเงียบๆ */
  async history(lineUserId: string) {
    const since = new Date(Date.now() - 24 * 36e5).toISOString();
    const r = await this.sb.from('bot_chat').select('role, content').eq('line_user_id', lineUserId).gte('created_at', since)
      .order('created_at', { ascending: false }).limit(20);
    if (r.error) return [];
    return ((r.data ?? []) as { role: 'user' | 'model'; content: string }[]).reverse();
  }

  async remember(lineUserId: string, question: string, answer: string) {
    const r = await this.sb.from('bot_chat').insert([
      { line_user_id: lineUserId, role: 'user', content: question.slice(0, 1000) },
      { line_user_id: lineUserId, role: 'model', content: answer.slice(0, 2000) },
    ]);
    if (r.error) return;
    await this.sb.from('bot_chat').delete().lt('created_at', new Date(Date.now() - 7 * 864e5).toISOString());
  }

  async forget(lineUserId: string) {
    await this.sb.from('bot_chat').delete().eq('line_user_id', lineUserId);
  }

  async linkedStaff(): Promise<(StaffUser & { line_user_id: string })[]> {
    const links = must(await this.sb.from('staff_line').select('user_id, line_user_id'), 'โหลดรายชื่อ LINE') as { user_id: string; line_user_id: string }[];
    if (!links.length) return [];
    const ps = must(await this.sb.from('profiles').select('*').in('id', links.map((l) => l.user_id)), 'โหลดโปรไฟล์') as ProfileRow[];
    return links.flatMap((l) => {
      const s = toStaff(ps.find((p) => p.id === l.user_id));
      return s ? [{ ...s, line_user_id: l.line_user_id }] : [];
    });
  }

  async recipients() {
    const out: Record<string, string[]> = { ico: [], itl: [], itm: [], admin: [] };
    for (const s of await this.linkedStaff()) out[s.role.toLowerCase()]?.push(s.line_user_id);
    return out;
  }
}

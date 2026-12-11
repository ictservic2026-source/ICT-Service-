/**
 * POST /api/admin — งานของศูนย์ดูแลระบบ (หน้า /admin) · ใช้ได้เฉพาะ ADMIN
 *
 * ตรวจสิทธิ์: header Authorization: Bearer <access token ของ Supabase> → บัญชีต้องเป็น ADMIN ที่ยังเปิดใช้งาน
 * ใช้ service_role ฝั่งเซิร์ฟเวอร์ (Vercel) เท่านั้น — เบราว์เซอร์ไม่เห็น key และไม่มีสิทธิ์แก้ profiles ตรง
 *
 * body.action:
 *  - "users"          → รายชื่อเจ้าหน้าที่ + การผูก LINE + เข้าใช้ล่าสุด
 *  - "invite"         { email, display_name, role }        → ส่งอีเมลเชิญตั้งรหัสผ่าน + สร้างสิทธิ์
 *  - "update"         { id, display_name?, role?, is_active? }
 *  - "reset_password" { id }                               → ส่งอีเมลตั้งรหัสผ่านใหม่ (Admin ไม่เห็นรหัสใคร)
 *  - "unlink_line"    { id }                               → ยกเลิกการผูก LINE
 *  - "health"         → ค่าตั้งระบบ, n8n ต่อติดไหม, ประวัติส่งแจ้งเตือนล่าสุด
 *  - "activity"       → ประวัติงานที่บัญชี ADMIN เป็นคนกด
 */
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROLES = ['ICO', 'ITL', 'ITM', 'ADMIN'] as const;
type Role = (typeof ROLES)[number];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function baseUrl(req: Request) {
  const env = process.env.APP_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  return (env || new URL(req.url).origin).replace(/\/+$/, '');
}
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

interface Me { id: string; display_name: string }
async function requireAdmin(req: Request, sb: SupabaseClient): Promise<Me | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: p } = await sb.from('profiles').select('id, display_name, role, is_active').eq('id', data.user.id).maybeSingle();
  if (!p || p.role !== 'ADMIN' || p.is_active === false) return null;
  return { id: p.id, display_name: p.display_name ?? '' };
}

async function authUsers(sb: SupabaseClient) {
  const out = new Map<string, { email: string; last_sign_in_at: string | null; invited: boolean }>();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data) break;
    for (const u of data.users) out.set(u.id, { email: u.email ?? '', last_sign_in_at: u.last_sign_in_at ?? null, invited: !u.last_sign_in_at && !!u.invited_at });
    if (data.users.length < 200) break;
  }
  return out;
}

async function activeAdmins(sb: SupabaseClient, exceptId?: string) {
  const { data } = await sb.from('profiles').select('id').eq('role', 'ADMIN').neq('is_active', false);
  return (data ?? []).filter((r) => r.id !== exceptId).length;
}

/** ลองเรียก webhook ของ n8n แบบ GET (ไม่ทำให้ flow ทำงาน) เพื่อดูว่าต่อถึงไหม */
async function probe(url: string | undefined) {
  if (!url) return { ok: false, text: 'ยังไม่ได้ตั้งค่าใน Vercel' };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(url, { method: 'GET', signal: ctrl.signal, headers: { 'ngrok-skip-browser-warning': '1' }, cache: 'no-store' });
    clearTimeout(timer);
    const ng = r.headers.get('ngrok-error-code');
    if (ng) return { ok: false, text: `ngrok ต่อไม่ถึง n8n (${ng}) — เครื่อง n8n หรือ ngrok อาจปิดอยู่` };
    if (r.status >= 500) return { ok: false, text: `n8n ตอบกลับผิดพลาด (HTTP ${r.status})` };
    return { ok: true, text: `ต่อถึง n8n ได้ (HTTP ${r.status})` };
  } catch (e) {
    return { ok: false, text: e instanceof Error && e.name === 'AbortError' ? 'n8n ไม่ตอบภายใน 6 วินาที' : 'ติดต่อ n8n ไม่ได้' };
  }
}

export async function POST(req: Request) {
  let sb: SupabaseClient;
  try { sb = getSupabaseAdmin(); } catch (e) { return bad(e instanceof Error ? e.message : 'server config', 503); }
  const me = await requireAdmin(req, sb);
  if (!me) return bad('ต้องเข้าสู่ระบบด้วยบัญชี Admin', 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return bad('invalid json'); }
  const id = String(b.id ?? '');

  try {
    switch (b.action) {
      case 'users': {
        const [{ data: profiles, error }, { data: lines }, au] = await Promise.all([
          sb.from('profiles').select('id, display_name, role, is_active, email').order('display_name'),
          sb.from('staff_line').select('user_id, line_name, linked_at'),
          authUsers(sb),
        ]);
        if (error) throw error;
        const line = new Map((lines ?? []).map((l) => [l.user_id, l]));
        return NextResponse.json({
          me: me.id,
          users: (profiles ?? []).filter((p) => ROLES.includes(p.role)).map((p) => {
            const a = au.get(p.id);
            const l = line.get(p.id);
            return {
              id: p.id, display_name: p.display_name ?? '', role: p.role, is_active: p.is_active !== false,
              email: p.email || a?.email || '', last_sign_in_at: a?.last_sign_in_at ?? null, invited: a?.invited ?? false,
              line_name: l ? (l.line_name || 'ผูกแล้ว') : null, line_linked_at: l?.linked_at ?? null,
            };
          }),
        });
      }

      case 'invite': {
        const email = String(b.email ?? '').trim().toLowerCase();
        const name = String(b.display_name ?? '').trim();
        const role = String(b.role ?? '') as Role;
        if (!EMAIL_RE.test(email)) return bad('รูปแบบอีเมลไม่ถูกต้อง');
        if (name.length < 2) return bad('กรุณาใส่ชื่อที่แสดงในระบบ');
        if (!ROLES.includes(role)) return bad('บทบาทไม่ถูกต้อง');
        const { data: dup } = await sb.from('profiles').select('id, display_name').ilike('email', email).maybeSingle();
        if (dup) return bad(`อีเมลนี้มีในระบบแล้ว (${dup.display_name}) — แก้บทบาทหรือเปิดใช้งานจากรายชื่อแทน`);
        let uid: string | null = null;
        let note = 'ส่งอีเมลเชิญแล้ว ให้ผู้ใช้กดลิงก์ในอีเมลเพื่อตั้งรหัสผ่าน';
        const inv = await sb.auth.admin.inviteUserByEmail(email, { redirectTo: `${baseUrl(req)}/reset-password` });
        if (inv.data?.user) uid = inv.data.user.id;
        else {
          // มีบัญชีเข้าสู่ระบบอยู่แล้ว (เช่นเคยสมัครไว้) แต่ยังไม่มีสิทธิ์ในระบบนี้ → ผูกสิทธิ์ให้บัญชีเดิม
          const au = await authUsers(sb);
          for (const [k, v] of au) if (v.email.toLowerCase() === email) uid = k;
          if (!uid) return bad(`ส่งอีเมลเชิญไม่สำเร็จ: ${inv.error?.message ?? 'ไม่ทราบสาเหตุ'}`, 502);
          note = 'อีเมลนี้มีบัญชีเข้าสู่ระบบอยู่แล้ว จึงเพิ่มสิทธิ์ให้บัญชีเดิม ผู้ใช้เข้าด้วยรหัสเดิมได้เลย (หรือกด "ส่งลิงก์ตั้งรหัสใหม่")';
        }
        const { error } = await sb.from('profiles').upsert({ id: uid, display_name: name, role, is_active: true, email }, { onConflict: 'id' });
        if (error) throw error;
        return NextResponse.json({ ok: true, note });
      }

      case 'update': {
        if (!UUID_RE.test(id)) return bad('ไม่พบผู้ใช้');
        const { data: cur } = await sb.from('profiles').select('id, role, is_active').eq('id', id).maybeSingle();
        if (!cur) return bad('ไม่พบผู้ใช้', 404);
        const patch: Record<string, unknown> = {};
        if (typeof b.display_name === 'string') {
          const n = b.display_name.trim();
          if (n.length < 2) return bad('ชื่อสั้นเกินไป');
          patch.display_name = n;
        }
        if (b.role !== undefined) {
          if (!ROLES.includes(b.role as Role)) return bad('บทบาทไม่ถูกต้อง');
          patch.role = b.role;
        }
        if (typeof b.is_active === 'boolean') patch.is_active = b.is_active;
        if (id === me.id && ((patch.role && patch.role !== 'ADMIN') || patch.is_active === false)) {
          return bad('เปลี่ยนบทบาทหรือปิดบัญชีของตัวเองไม่ได้ — ให้ Admin คนอื่นทำ เพื่อไม่ให้ระบบไม่เหลือผู้ดูแล');
        }
        const losingAdmin = cur.role === 'ADMIN' && ((patch.role && patch.role !== 'ADMIN') || patch.is_active === false);
        if (losingAdmin && (await activeAdmins(sb, id)) < 1) return bad('ต้องเหลือ Admin ที่ใช้งานได้อย่างน้อย 1 คน');
        if (!Object.keys(patch).length) return bad('ไม่มีอะไรเปลี่ยน');
        const { error } = await sb.from('profiles').update(patch).eq('id', id);
        if (error) throw error;
        return NextResponse.json({ ok: true });
      }

      case 'reset_password': {
        if (!UUID_RE.test(id)) return bad('ไม่พบผู้ใช้');
        const { data: p } = await sb.from('profiles').select('email').eq('id', id).maybeSingle();
        const email = p?.email || (await authUsers(sb)).get(id)?.email;
        if (!email) return bad('ผู้ใช้นี้ไม่มีอีเมลในระบบ');
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${baseUrl(req)}/reset-password` });
        if (error) return bad(`ส่งอีเมลไม่สำเร็จ: ${error.message}`, 502);
        return NextResponse.json({ ok: true, note: `ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้ว` });
      }

      case 'unlink_line': {
        if (!UUID_RE.test(id)) return bad('ไม่พบผู้ใช้');
        const { error } = await sb.from('staff_line').delete().eq('user_id', id);
        if (error) throw error;
        return NextResponse.json({ ok: true });
      }

      case 'health': {
        const [n8n, bot, logRes, lines, lastTicket] = await Promise.all([
          probe(process.env.N8N_WEBHOOK_URL),
          probe(process.env.N8N_BOT_WEBHOOK_URL),
          sb.from('notify_log').select('id, ticket_no, event, ok, detail, created_at').order('created_at', { ascending: false }).limit(40),
          sb.from('staff_line').select('user_id'),
          sb.from('tickets').select('ticket_no, created_at').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        ]);
        const ids = (lines.data ?? []).map((l) => l.user_id);
        const linked: Record<string, number> = { ICO: 0, ITL: 0, ITM: 0, ADMIN: 0 };
        if (ids.length) {
          const { data: ps } = await sb.from('profiles').select('role, is_active').in('id', ids);
          for (const p of ps ?? []) if (p.is_active !== false && p.role in linked) linked[p.role]++;
        }
        const set = (v?: string) => !!v && v.trim().length > 0;
        return NextResponse.json({
          checks: [
            { key: 'n8n', label: 'n8n แจ้งเตือน (อีเมล + LINE)', ...n8n },
            { key: 'n8n_bot', label: 'n8n บอต LINE', ...bot },
            { key: 'line_secret', label: 'LINE Channel Secret', ok: set(process.env.LINE_CHANNEL_SECRET), text: set(process.env.LINE_CHANNEL_SECRET) ? 'ตั้งแล้ว' : 'ยังไม่ได้ตั้ง — บอตรับข้อความจาก LINE ไม่ได้' },
            { key: 'bot_secret', label: 'รหัสระหว่างเว็บกับ n8n (BOT_API_SECRET)', ok: (process.env.BOT_API_SECRET ?? '').length >= 16, text: (process.env.BOT_API_SECRET ?? '').length >= 16 ? 'ตั้งแล้ว' : 'ยังไม่ได้ตั้ง หรือสั้นกว่า 16 ตัว' },
            { key: 'gemini', label: 'Gemini (บอตตอบคำถาม)', ok: set(process.env.GEMINI_API_KEY), text: set(process.env.GEMINI_API_KEY) ? `ตั้งแล้ว · โมเดล ${process.env.GEMINI_MODEL || 'ค่าเริ่มต้น'}` : 'ยังไม่ได้ตั้ง — บอตตอบได้เฉพาะคำสั่งพื้นฐาน' },
            { key: 'base', label: 'ที่อยู่เว็บในลิงก์อีเมล/LINE', ok: true, text: baseUrl(req) },
          ],
          linked,
          last_ticket: lastTicket.data ?? null,
          notify_log_ready: !logRes.error,
          notify_log: logRes.data ?? [],
        });
      }

      case 'activity': {
        const { data: admins } = await sb.from('profiles').select('display_name').eq('role', 'ADMIN');
        const names = (admins ?? []).map((a) => a.display_name).filter(Boolean);
        if (!names.length) return NextResponse.json({ items: [] });
        const { data, error } = await sb.from('tickets_log').select('id, ticket_no, step_name, status, action_by, comment, created_at')
          .in('action_by', names).order('created_at', { ascending: false }).limit(200);
        if (error) throw error;
        return NextResponse.json({ items: data ?? [] });
      }

      default:
        return bad('unknown action');
    }
  } catch (e) {
    console.error('[api/admin]', e);
    return bad('เกิดข้อผิดพลาดฝั่งเซิร์ฟเวอร์', 500);
  }
}

/**
 * POST /api/bot — API ของแชตบอตสำหรับ n8n (เรียกจาก n8n เท่านั้น ต้องมี header x-ict-bot-secret)
 *
 * body.action:
 *  - "event"      { event }                               → คำตอบของ event จาก LINE (หรือ needs_ai + prompt ให้ Gemini)
 *  - "intent"     { line_user_id, reply_token, intent }   → ผลตีความจาก Gemini → คำตอบ
 *  - "recipients" {}                                      → LINE userId ที่ผูกแล้ว แยกตามบทบาท { ico, itl, itm, admin }
 *  - "digest"     {}                                      → สรุปงานค้างรายคน [{ to, messages }] (ตั้งเวลาใน n8n)
 *
 * Environment (Vercel → Settings → Environment Variables):
 *  SUPABASE_SERVICE_ROLE_KEY, BOT_API_SECRET, APP_BASE_URL (เช่น https://ict-service.vercel.app)
 *  GEMINI_API_KEY (+ GEMINI_MODEL) — ให้บอตอ่านข้อมูลจริงแล้วอธิบาย/วิเคราะห์
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAutomation } from '@/lib/automation';
import { SupabaseRepository } from '@/lib/services/supabaseRepository';
import { TicketActions } from '@/lib/services/ticketActions';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { dailyDigest, handleEvent, handleIntent, type BotDeps, type LineEvent } from '@/lib/bot/core';
import { SupabaseBotStore } from '@/lib/bot/store';
import { geminiFromEnv } from '@/lib/bot/gemini';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Gemini 2 รอบ (แปลคำถาม + อธิบาย) + ดึงข้อมูล — เผื่อเวลาไว้ */
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const want = process.env.BOT_API_SECRET ?? '';
  const got = req.headers.get('x-ict-bot-secret') ?? '';
  if (want.length < 16 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

function baseUrl(req: Request): string {
  const env = process.env.APP_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  return (env || new URL(req.url).origin).replace(/\/+$/, '');
}

function deps(req: Request): { d: BotDeps; store: SupabaseBotStore } {
  const sb = getSupabaseAdmin();
  const base = baseUrl(req);
  const repo = new SupabaseRepository(sb);
  const store = new SupabaseBotStore(sb);
  return { d: { store, repo, actions: new TicketActions(repo, getAutomation(), () => base), baseUrl: base, ai: geminiFromEnv() }, store };
}

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  try {
    const { d, store } = deps(req);
    switch (body.action) {
      case 'event':
        return NextResponse.json(await handleEvent(d, (body.event ?? {}) as LineEvent));
      case 'intent':
        return NextResponse.json(await handleIntent(d, String(body.line_user_id ?? ''), body.reply_token ? String(body.reply_token) : undefined, body.intent));
      case 'recipients':
        return NextResponse.json(await store.recipients());
      case 'digest':
        return NextResponse.json({ items: await dailyDigest(d, await store.linkedStaff()) });
      default:
        return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    }
  } catch (e) {
    console.error('[api/bot]', e);
    return NextResponse.json({ error: 'internal error', messages: [] }, { status: 500 });
  }
}

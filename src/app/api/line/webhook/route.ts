/**
 * POST /api/line/webhook — Webhook URL ที่ตั้งใน LINE Developers (ต้องเป็น https จึงใช้ Vercel รับแทน n8n)
 *
 * ตรวจลายเซ็น x-line-signature ด้วย LINE_CHANNEL_SECRET แล้วส่งต่อ body เดิมไป n8n (N8N_BOT_WEBHOOK_URL)
 * พร้อม header x-ict-bot-secret — n8n อยู่หลัง IP:Port แบบ http ได้ ไม่ต้องมีโดเมน/SSL
 * ตอบ LINE 200 เสมอเมื่อลายเซ็นถูก (LINE จะไม่ส่งซ้ำ) — ถ้า n8n ล่ม บันทึกไว้ใน log ของ Vercel
 *
 * Environment: LINE_CHANNEL_SECRET, N8N_BOT_WEBHOOK_URL, BOT_API_SECRET
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validSignature(raw: string, sig: string | null): boolean {
  // trim: กันเว้นวรรค/ขึ้นบรรทัดที่ติดมาตอนวางค่าใน Vercel
  const secret = process.env.LINE_CHANNEL_SECRET?.trim();
  if (!secret || !sig) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(raw).digest('base64'));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get('x-line-signature'))) {
    const sec = process.env.LINE_CHANNEL_SECRET ?? '';
    console.error('[line/webhook] ลายเซ็นไม่ตรง', { hasSignature: !!req.headers.get('x-line-signature'), secretLength: sec.length, secretTrimmedLength: sec.trim().length });
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
  }
  const url = process.env.N8N_BOT_WEBHOOK_URL;
  let events: unknown[] = [];
  try { events = (JSON.parse(raw) as { events?: unknown[] }).events ?? []; } catch { /* ignore */ }
  // ปุ่ม "Verify" ใน LINE Developers ส่ง events ว่าง → ตอบ 200 ได้เลย
  if (!events.length || !url) {
    if (!url) console.error('[line/webhook] ยังไม่ได้ตั้ง N8N_BOT_WEBHOOK_URL');
    return NextResponse.json({ ok: true });
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-ict-bot-secret': process.env.BOT_API_SECRET ?? '', 'ngrok-skip-browser-warning': '1' },
      body: raw,
    });
    clearTimeout(timer);
    if (!r.ok) console.error('[line/webhook] n8n ตอบ', r.status);
  } catch (e) {
    console.error('[line/webhook] ส่งต่อ n8n ไม่สำเร็จ', e);
  }
  return NextResponse.json({ ok: true });
}

/** ตรวจการตั้งค่า (ไม่เปิดเผยค่าลับ): secret ของ LINE ต้องยาว 32 ตัว */
export function GET() {
  const sec = process.env.LINE_CHANNEL_SECRET ?? '';
  return NextResponse.json({
    ok: true, hint: 'LINE webhook endpoint — ใช้ POST',
    line_channel_secret: sec ? `ตั้งแล้ว (ยาว ${sec.trim().length} ตัว${sec.length !== sec.trim().length ? ', มีเว้นวรรคติดมา' : ''}${/^[0-9a-f]{32}$/.test(sec.trim()) ? '' : ', รูปแบบไม่ใช่ 32 ตัว 0-9a-f'})` : 'ยังไม่ได้ตั้ง',
    n8n_bot_webhook: process.env.N8N_BOT_WEBHOOK_URL ? 'ตั้งแล้ว' : 'ยังไม่ได้ตั้ง',
    bot_api_secret: process.env.BOT_API_SECRET ? 'ตั้งแล้ว' : 'ยังไม่ได้ตั้ง',
  });
}

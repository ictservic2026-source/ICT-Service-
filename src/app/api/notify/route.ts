/**
 * POST /api/notify — ทางส่งแจ้งเตือน (อีเมล + LINE) จากเว็บไป n8n
 *
 * ทำไมไม่ให้เบราว์เซอร์ยิง n8n ตรง:
 *  - n8n อยู่หลัง http://IP:Port → หน้าเว็บ https บล็อก (mixed content) และจะเปิดเผย URL webhook ให้ทุกคน
 *  - ที่นี่ตรวจกับฐานข้อมูลก่อนส่ง: งานต้องมีจริง สถานะต้องตรงกับเหตุการณ์ และแทนอีเมล/ลิงก์ด้วยค่าจากฐานข้อมูล
 *    → คนนอกปลอม payload ให้ระบบส่งอีเมลหลอกไปหาใครก็ได้ไม่ได้
 *
 * Environment (Vercel): N8N_WEBHOOK_URL, BOT_API_SECRET, SUPABASE_SERVICE_ROLE_KEY, APP_BASE_URL
 */
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_RE = /^ICT-\d{4}-\d{1,6}$/;
const EVENTS = new Set([
  'OPEN', 'MANAGER_APPROVE', 'ICT_ACTION', 'ICO_DRAFT', 'DIRECT_FORWARD_ITL', 'ITL_APPROVE', 'IT_MGR_APPROVE',
  'REJECTED', 'CANCELLED', 'DONE', 'SURVEY_SUBMITTED',
]);
/** เหตุการณ์ที่ไม่เปลี่ยนสถานะงาน (ไม่ต้องเทียบ new_status) */
const NO_STATUS_CHECK = new Set(['ICO_DRAFT', 'SURVEY_SUBMITTED']);

function baseUrl(req: Request) {
  const env = process.env.APP_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  return (env || new URL(req.url).origin).replace(/\/+$/, '');
}

export async function POST(req: Request) {
  const url = process.env.N8N_WEBHOOK_URL;
  if (!url) return NextResponse.json({ error: 'ยังไม่ได้ตั้งค่า N8N_WEBHOOK_URL' }, { status: 503 });

  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const no = String(p.ticket_no ?? '');
  const ev = String(p.event ?? '');
  if (!NO_RE.test(no) || !EVENTS.has(ev)) return NextResponse.json({ error: 'invalid event' }, { status: 400 });

  // ตรวจกับฐานข้อมูล
  const sb = getSupabaseAdmin();
  const { data: t, error } = await sb.from('tickets').select('*').eq('ticket_no', no).maybeSingle();
  if (error) { console.error('[api/notify]', error); return NextResponse.json({ error: 'db error' }, { status: 500 }); }
  if (!t) return NextResponse.json({ error: 'ticket not found' }, { status: 404 });
  if (!NO_STATUS_CHECK.has(ev) && p.new_status && p.new_status !== t.status) {
    return NextResponse.json({ error: 'status mismatch' }, { status: 409 });
  }

  // ค่าที่ใช้ส่งอีเมล/ลิงก์ มาจากฐานข้อมูลเสมอ (ไม่เชื่อค่าจากเบราว์เซอร์)
  const base = baseUrl(req);
  const fromDb = {
    requester_name: t.requester_name ?? '', requester_email: t.requester_email ?? '', manager_email: t.manager_email ?? '',
    department: t.department ?? '', location: t.location ?? '', asset_id: t.asset_id ?? '',
    issue_detail: t.issue_detail ?? '', request_date: t.request_date ?? '', required_date: t.required_date ?? '',
  };
  const links: Record<string, string> = {};
  if ('approve_link' in p) links.approve_link = t.approve_token ? `${base}/approve/${t.approve_token}` : '';
  if ('track_link' in p) links.track_link = t.track_token ? `${base}/track/${t.track_token}` : '';
  if ('survey_link' in p) links.survey_link = t.survey_token ? `${base}/survey/${t.survey_token}` : '';
  // รายละเอียดงานที่ ICO/ITL บันทึก — เติมให้ทุกเหตุการณ์ (เช่น ITL อนุมัติ → IT Manager เห็นรายละเอียดงานในการ์ด LINE ด้วย)
  // ใช้ค่าในเหตุการณ์ก่อน ถ้าไม่มีค่อยเติมจากฐานข้อมูล
  const { data: sv } = await sb.from('ticket_services').select('*').eq('ticket_no', no).maybeSingle();
  const work: Record<string, unknown> = {};
  if (sv) {
    let wsName = '';
    if (sv.work_status) {
      const { data: w } = await sb.from('work_status_master').select('name_th, icon').eq('code', sv.work_status).maybeSingle();
      wsName = w ? `${w.icon ?? ''} ${w.name_th}`.trim() : String(sv.work_status);
    }
    const fill: Record<string, unknown> = {
      staff_name: sv.staff_name, job_category: sv.job_category, service_asset_id: sv.asset_id, priority: sv.priority,
      inspection_detail: sv.inspection_detail, action_detail: sv.action_detail, spare_parts: sv.spare_parts_detail,
      repair_cost: sv.repair_cost, cost_estimate_min: sv.cost_estimate_min, cost_estimate_max: sv.cost_estimate_max,
      finish_date: sv.finish_date, work_owner: sv.work_owner, work_status_name: wsName, work_status_note: sv.work_status_note,
      recommendations: sv.recommendations, additional_notes: sv.additional_notes,
    };
    for (const [k, v] of Object.entries(fill)) {
      if (v != null && v !== '' && (p[k] == null || p[k] === '' || p[k] === 0)) work[k] = v;
    }
  }
  if (t.itl_comment && !p.itl_comment) work.itl_comment = t.itl_comment;
  if (t.itl_name && !p.itl_name) work.itl_name = t.itl_name;
  const body = { ...p, ...work, ...fromDb, ...links };

  // บันทึกผลการส่งทุกครั้ง (migration 013) — ถ้ายังไม่ได้รัน migration หรือบันทึกไม่ได้ ก็ส่งแจ้งเตือนต่อตามปกติ
  const logResult = async (ok: boolean, detail: string) => {
    try { await sb.from('notify_log').insert({ ticket_no: no, event: ev, ok, detail }); } catch { /* ignore */ }
  };

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch(url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-ict-bot-secret': process.env.BOT_API_SECRET ?? '', 'ngrok-skip-browser-warning': '1' },
      body: JSON.stringify(body),
    });
    clearTimeout(timer);
    if (!r.ok) { await logResult(false, `n8n ตอบกลับ HTTP ${r.status}`); return NextResponse.json({ error: `n8n HTTP ${r.status}` }, { status: 502 }); }
    await logResult(true, 'ส่งถึง n8n แล้ว');
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('[api/notify] ส่งต่อ n8n ไม่สำเร็จ', e);
    await logResult(false, e instanceof Error && e.name === 'AbortError' ? 'n8n ไม่ตอบภายใน 9 วินาที' : 'ติดต่อ n8n ไม่ได้ (n8n/ngrok อาจปิดอยู่)');
    return NextResponse.json({ error: 'n8n unreachable' }, { status: 502 });
  }
}

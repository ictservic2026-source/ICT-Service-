import { MockAutomation } from './mockAutomation';
import { N8nAutomation } from './n8nAutomation';
import type { AutomationService } from './types';

export type { AutomationService } from './types';

let instance: AutomationService | null = null;

/**
 * เลือก implementation ตาม NEXT_PUBLIC_AUTOMATION_MODE (ค่าเริ่มต้น mock)
 * n8n:
 *  - เบราว์เซอร์ → /api/notify (เซิร์ฟเวอร์ตรวจกับฐานข้อมูลแล้วส่งต่อ n8n) — ไม่ต้องตั้ง NEXT_PUBLIC_N8N_WEBHOOK_URL
 *    (ถ้าตั้งไว้ จะยิงตรงแบบเดิม — ใช้ได้เฉพาะ n8n ที่เป็น https)
 *  - เซิร์ฟเวอร์ (แชตบอต /api/bot) → N8N_WEBHOOK_URL ตรง พร้อม header x-ict-bot-secret
 */
export function getAutomation(): AutomationService {
  if (instance) return instance;
  const mode = process.env.NEXT_PUBLIC_AUTOMATION_MODE;
  if (mode === 'n8n') {
    if (typeof window === 'undefined') {
      // ฝั่งเซิร์ฟเวอร์ (แชตบอตอนุมัติ) → ผ่าน /api/notify ของเว็บเอง เพื่อตรวจ + เติมรายละเอียดงานแบบเดียวกับเบราว์เซอร์
      const base = (process.env.APP_BASE_URL || '').replace(/\/+$/, '');
      const url = base ? `${base}/api/notify` : (process.env.N8N_WEBHOOK_URL || process.env.NEXT_PUBLIC_N8N_WEBHOOK_URL);
      if (url) instance = new N8nAutomation(url, { 'x-ict-bot-secret': process.env.BOT_API_SECRET ?? '', 'ngrok-skip-browser-warning': '1' });
    } else {
      instance = new N8nAutomation(process.env.NEXT_PUBLIC_N8N_WEBHOOK_URL || '/api/notify');
    }
  }
  instance ??= new MockAutomation(process.env.NEXT_PUBLIC_DATA_SOURCE !== 'mock');
  return instance;
}

/** สำหรับ unit test */
export function setAutomation(a: AutomationService) { instance = a; }

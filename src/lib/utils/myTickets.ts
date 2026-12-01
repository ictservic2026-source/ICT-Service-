/**
 * งานที่แจ้งจากเครื่องนี้ — เก็บเลขที่งาน + ลิงก์ติดตามไว้ใน localStorage ของเบราว์เซอร์
 *
 * ผู้แจ้งไม่ต้องล็อกอิน ระบบจึงไม่รู้ว่างานไหนเป็นของใคร หน้าแรกจึงแสดงเฉพาะงาน
 * ที่แจ้งจากเครื่องนี้เพื่อให้กดดูต่อได้สะดวก ส่วนการค้นหางานยังต้องใช้เลขที่งานคู่กับอีเมลเหมือนเดิม
 * (ข้อมูลที่เก็บมีแค่เลขที่งาน หัวข้อ และ track token ซึ่งผู้แจ้งได้รับทางอีเมลอยู่แล้ว)
 */
import type { Ticket } from '@/types';

const KEY = 'ict.myTickets';
const MAX = 10;

export interface MyTicket {
  ticket_no: string;
  track_token: string | null;
  issue_detail: string;
  request_date: string;
}

export function readMyTickets(): MyTicket[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is MyTicket => !!x && typeof x.ticket_no === 'string').slice(0, MAX);
  } catch {
    return [];
  }
}

export function rememberMyTicket(t: Ticket): void {
  if (typeof window === 'undefined') return;
  const row: MyTicket = {
    ticket_no: t.ticket_no,
    track_token: t.track_token ?? null,
    issue_detail: t.issue_detail,
    request_date: t.request_date,
  };
  try {
    const next = [row, ...readMyTickets().filter((x) => x.ticket_no !== row.ticket_no)].slice(0, MAX);
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* โหมดส่วนตัว/พื้นที่เต็ม — ข้ามไป ผู้แจ้งยังค้นด้วยเลขที่งาน + อีเมลได้ */
  }
}

export function forgetMyTickets(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ไม่เป็นไร */
  }
}

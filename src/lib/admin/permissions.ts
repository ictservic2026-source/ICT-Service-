/**
 * ตารางสิทธิ์แต่ละบทบาท (แสดงในหน้า /admin → "สิทธิ์แต่ละบทบาท")
 *
 * ที่มาของแต่ละแถว — ถ้าแก้กฎในไฟล์ต้นทาง ต้องแก้ตารางนี้ให้ตรงกันด้วย:
 *  - หน้าเว็บ         : STAFF_NAV ใน components/layout/StaffShell.tsx (สร้างอัตโนมัติในหน้า /admin ไม่ได้อยู่ในไฟล์นี้)
 *  - ทำงานในเคส       : components/tickets/TicketModal.tsx (เงื่อนไข portal === ...) + lib/workflow/machine.ts
 *  - บอต LINE         : lib/bot/core.ts (decisionButtons: can('ITL') / can('ITM'))
 *  - การ์ดแจ้งเตือน   : n8n โหนด "เตรียมข้อความ LINE" (PLAN)
 * ADMIN: เข้าได้ทุกหน้าและทำได้ทุกขั้น (migration 005) — ทำผ่าน "ดูในมุมมอง" ของบทบาทนั้น
 */
import type { Role } from '@/types';

/** true = ทำได้ · false = ไม่ได้ · ข้อความ = ทำได้แบบมีเงื่อนไข */
export type Cell = boolean | string;
export interface PermRow {
  label: string;
  hint?: string;
  cells: Record<Role, Cell>;
  /** หน้าที่ใช้ฟังก์ชันนี้ — กด "ลองดู" แล้วเปิดในมุมมองบทบาทนั้น */
  page?: string;
}
export interface PermGroup { title: string; note?: string; rows: PermRow[] }

const A = 'ผ่านมุมมอง';

export const WORK_PERMS: PermGroup = {
  title: 'ทำงานในเคส (หน้าต่างงาน)',
  note: 'ปุ่มขึ้นตามบทบาทของหน้าที่เปิดอยู่ และสถานะงานตอนนั้น',
  rows: [
    { label: 'รับงาน · บันทึกการตรวจและแก้ไข · ส่งต่อ ITL', hint: 'สถานะ: แจ้งใหม่ / รอหัวหน้า / ICO กำลังทำ', page: '/ico',
      cells: { ICO: true, ITL: false, ITM: false, ADMIN: A } },
    { label: 'ส่งตรง ITL (ให้ ITL ทำเอง)', page: '/ico',
      cells: { ICO: true, ITL: false, ITM: false, ADMIN: A } },
    { label: 'รับงานไปทำเองแทน ICO', hint: 'เช่น ICO ลา แต่มีเคสเข้ามา', page: '/itl',
      cells: { ICO: false, ITL: true, ITM: false, ADMIN: A } },
    { label: 'บันทึกงาน Direct ITL', page: '/itl',
      cells: { ICO: false, ITL: true, ITM: false, ADMIN: A } },
    { label: 'ตรวจงาน · อนุมัติส่ง IT Manager · ตีกลับ ICO', page: '/itl',
      cells: { ICO: false, ITL: true, ITM: false, ADMIN: A } },
    { label: 'อนุมัติขั้นสุดท้าย · ตีกลับ ICO/ITL', page: '/itm',
      cells: { ICO: false, ITL: false, ITM: true, ADMIN: A } },
    { label: 'ยกเลิกงาน (ต้องใส่เหตุผล)', hint: 'แจ้ง LINE ทุกบทบาทยกเว้นคนกด', page: '/ico',
      cells: { ICO: 'ก่อนส่ง ITL หรือตอนรอปิดงาน', ITL: false, ITM: 'ตอนรออนุมัติ', ADMIN: A } },
    { label: 'ปิดงาน', page: '/ico',
      cells: { ICO: 'หลัง IT Manager อนุมัติ', ITL: 'เฉพาะงาน Direct ITL หลังอนุมัติ', ITM: false, ADMIN: A } },
    { label: 'อัปเดตสถานะงาน (รอของ, ออก PR ฯลฯ)', page: '/ico',
      cells: { ICO: 'ยกเว้นงาน Direct ITL', ITL: true, ITM: true, ADMIN: A } },
    { label: 'คอมเมนต์ · บันทึกภายใน · แท็กบทบาท', page: '/ico',
      cells: { ICO: true, ITL: true, ITM: true, ADMIN: A } },
    { label: 'แนบเอกสารเพิ่ม (แม้ส่งอนุมัติแล้ว)', hint: 'งานที่บันทึกแล้วและยังไม่ปิด · เพิ่มได้อย่างเดียว', page: '/ico',
      cells: { ICO: true, ITL: true, ITM: false, ADMIN: A } },
    { label: 'ลายเซ็นในใบงาน PDF', hint: 'ลงตอนบันทึก/อนุมัติขั้นของตัวเอง', page: '/ico',
      cells: { ICO: true, ITL: true, ITM: true, ADMIN: A } },
    { label: 'เห็นค่าใช้จ่ายในรายการงาน + ตัวกรองค่าใช้จ่าย', page: '/ico',
      cells: { ICO: true, ITL: false, ITM: true, ADMIN: A } },
  ],
};

export const BOT_PERMS: PermGroup = {
  title: 'บอต LINE (ต้องผูก LINE ก่อน)',
  rows: [
    { label: 'งานของฉัน · สรุปยอด · ค้นหาเคส · ถามข้อมูล', cells: { ICO: true, ITL: true, ITM: true, ADMIN: 'เห็นแบบ ICO' } },
    { label: 'กดอนุมัติ / ตีกลับ ขั้น ITL ในแชต', cells: { ICO: false, ITL: true, ITM: false, ADMIN: true } },
    { label: 'กดอนุมัติ / ตีกลับ / ยกเลิก ขั้น IT Manager ในแชต', cells: { ICO: false, ITL: false, ITM: true, ADMIN: true } },
  ],
};

export const NOTIFY_PERMS: PermGroup = {
  title: 'การ์ดแจ้งเตือน LINE ที่ได้รับ (ตั้งใน n8n)',
  note: 'Admin ไม่ได้รับการ์ด · ถ้าบทบาทนั้นยังไม่มีใครผูก LINE จะส่งไป LINE_TO ใน n8n แทน',
  rows: [
    { label: 'งานใหม่ หัวหน้าอนุมัติแล้ว', cells: { ICO: true, ITL: false, ITM: false, ADMIN: false } },
    { label: 'งานถูกตีกลับ ขอให้แก้ไข', cells: { ICO: 'ตีกลับ ICO', ITL: 'IT Manager ตีกลับ ITL', ITM: false, ADMIN: false } },
    { label: 'มีงานรอตรวจ / ICO ส่งตรง ITL', cells: { ICO: false, ITL: true, ITM: false, ADMIN: false } },
    { label: 'มีงานรออนุมัติขั้นสุดท้าย', cells: { ICO: false, ITL: false, ITM: true, ADMIN: false } },
    { label: 'IT Manager อนุมัติแล้ว กรุณาปิดงาน', cells: { ICO: true, ITL: false, ITM: false, ADMIN: false } },
    { label: 'งานถูกยกเลิก (บอกใครยกเลิก + เหตุผล)', cells: { ICO: 'ถ้าไม่ได้กดเอง', ITL: true, ITM: 'ถ้าไม่ได้กดเอง', ADMIN: false } },
    { label: 'ผู้แจ้งส่งแบบประเมินแล้ว', cells: { ICO: true, ITL: true, ITM: false, ADMIN: false } },
  ],
};

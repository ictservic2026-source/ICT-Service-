import type { JobCategory, Priority, Role, TicketStatus, WorkStatusMaster } from '@/types';

/** รายการฝ่าย/แผนก — คัดลอกจาก <select id="department"> ของ index.html เดิม */
export const DEPARTMENTS = [
  'EOP', 'ACC/FN', 'QAQC', 'ST', 'QS', 'Store', 'การตลาด', 'Sale&EN', 'R&D', 'PU', 'PC', 'HR', 'GA',
  'IM-EX', 'ICT', 'PD/Injection', 'PD/Dip molding', 'PD/Extrusion', 'PD/Packing', 'PD/Dip coating',
  'PE', 'PE/MA', 'Other',
] as const;

export const JOB_CATEGORIES: { value: JobCategory; label: string }[] = [
  { value: 'Hardware', label: 'Hardware' },
  { value: 'Computer', label: 'Computer' },
  { value: 'Accessary', label: 'Accessary' },
  { value: 'Software', label: 'Software' },
  { value: 'Network', label: 'Network' },
  { value: 'Cross Dept.', label: 'Cross Dept. (งานนอกแผนก)' },
  { value: 'Other', label: 'อื่นๆ' },
];

/**
 * ───────── หน้าสาธารณะของผู้แจ้ง (แจ้งงาน / ติดตาม / ประเมิน) ─────────
 * ผู้แจ้งไม่รู้จัก ICO / ITL / ITM จึงใช้คำกลางว่า "ทีม ICT" และยุบขั้นอนุมัติภายในของ ICT
 * ให้เหลือขั้นเดียว — ฝั่งเจ้าหน้าที่ยังเห็นขั้นจริงครบเหมือนเดิมที่ STATUS_META / TICKET_STEPS
 */

/** การ์ดเลือกหัวข้อในหน้าแจ้งงาน — ผู้แจ้งเลือกเอง แล้วเก็บที่ tickets.job_category (migration 008) */
export const REQUEST_CATEGORIES: { value: JobCategory; title: string; hint: string }[] = [
  { value: 'Computer', title: 'คอมพิวเตอร์ / โน้ตบุ๊ก', hint: 'เปิดไม่ติด ช้า จอมีปัญหา' },
  { value: 'Hardware', title: 'เครื่องพิมพ์ / อุปกรณ์', hint: 'ปริ้นเตอร์ UPS โทรศัพท์ กล้อง' },
  { value: 'Accessary', title: 'อุปกรณ์เสริม', hint: 'เมาส์ คีย์บอร์ด สายชาร์จ แบต' },
  { value: 'Software', title: 'โปรแกรม / ERP', hint: 'ลงโปรแกรม ขอสิทธิ์ แก้ฟอร์ม' },
  { value: 'Network', title: 'อินเทอร์เน็ต / Wi-Fi', hint: 'เน็ตหลุด ต่อไม่ได้ อีเมล' },
  { value: 'Cross Dept.', title: 'งานข้ามแผนก', hint: 'ต้องประสานหลายแผนก' },
  { value: 'Other', title: 'อื่นๆ / ไม่แน่ใจ', hint: 'ICT จะช่วยจัดหมวดให้' },
];

/** ป้ายสถานะที่ผู้แจ้งเห็น */
export const PUBLIC_STATUS_LABEL: Record<TicketStatus, string> = {
  OPEN: 'รอหัวหน้างานอนุมัติ',
  MGR_WAIT: 'รอหัวหน้างานอนุมัติ',
  ICO_WORK: 'ICT กำลังดำเนินการ',
  ITL_WAIT: 'ICT กำลังตรวจ',
  ITM_WAIT: 'รอ ICT อนุมัติ',
  ICO_FINAL: 'อนุมัติแล้ว รอดำเนินการ',
  DONE: 'เสร็จสิ้น',
  REJECTED: 'หัวหน้างานไม่อนุมัติ',
  CANCELLED: 'ยกเลิก',
};

/** บรรทัด "ตอนนี้:" ในหน้าติดตามงาน */
export const PUBLIC_STATUS_NOW: Record<TicketStatus, string> = {
  OPEN: 'รอหัวหน้างานของคุณอนุมัติผ่านลิงก์ในอีเมล',
  MGR_WAIT: 'รอหัวหน้างานของคุณอนุมัติผ่านลิงก์ในอีเมล',
  ICO_WORK: 'ทีม ICT รับเรื่องแล้ว กำลังตรวจสอบและแก้ไข',
  ITL_WAIT: 'ทีม ICT แก้ไขแล้ว อยู่ระหว่างหัวหน้า ICT ตรวจ',
  ITM_WAIT: 'รอผู้จัดการ ICT อนุมัติ',
  ICO_FINAL: 'อนุมัติครบแล้ว ทีม ICT กำลังดำเนินการขั้นสุดท้าย',
  DONE: 'งานเสร็จเรียบร้อย',
  REJECTED: 'หัวหน้างานไม่อนุมัติคำขอนี้ สอบถามหัวหน้างานของคุณได้โดยตรง',
  CANCELLED: 'งานนี้ถูกยกเลิก',
};

/** ความคืบหน้า 5 ขั้นที่ผู้แจ้งเห็น (ยุบ ITL + IT Manager เป็นขั้นเดียว) */
export const PUBLIC_STEPS = ['แจ้งปัญหา', 'หัวหน้างานอนุมัติ', 'ทีม ICT ดำเนินการ', 'ICT ตรวจและอนุมัติ', 'เสร็จสิ้น'] as const;

/** ขั้นที่งานอยู่ตอนนี้ (0-based; = PUBLIC_STEPS.length แปลว่าจบแล้ว) */
export const PUBLIC_STEP_OF: Record<TicketStatus, number> = {
  OPEN: 1, MGR_WAIT: 1, ICO_WORK: 2, ITL_WAIT: 3, ITM_WAIT: 3, ICO_FINAL: 3,
  DONE: 5, REJECTED: 5, CANCELLED: 5,
};

export const PRIORITIES: { value: Priority; label: string; hint: string }[] = [
  { value: 'NORMAL', label: 'ปกติ', hint: 'NORMAL' },
  { value: 'URGENT', label: 'ด่วน', hint: 'URGENT' },
];

export const CLOSE_RESULTS = [
  { value: 'RESOLVED', label: 'ซ่อม/แก้ไขแล้ว', hint: 'ของเดิมกลับมาใช้ได้ (รวมที่ส่งซ่อมข้างนอก)' },
  { value: 'REPLACED', label: 'เปลี่ยนอุปกรณ์', hint: 'เปลี่ยนตัวใหม่หรือตัวสำรองให้' },
  { value: 'SERVICE', label: 'ให้บริการตามที่ขอ', hint: 'เช่น ดูกล้อง สร้างอีเมล ลงโปรแกรม' },
  { value: 'UNRESOLVED', label: 'แก้ไม่ได้', hint: 'ซ่อมไม่ได้หรือไม่คุ้มซ่อม และไม่ได้เปลี่ยนให้' },
] as const;
/** ชื่อผลลัพธ์สำหรับแสดงผล — รวมค่าเดิมที่เลิกให้เลือกแล้ว (งานเก่า) · ต้องตรงกับ CLOSE ใน n8n "เตรียมข้อมูลอีเมล" */
export const CLOSE_RESULT_LABEL: Record<string, string> = {
  ...Object.fromEntries(CLOSE_RESULTS.map((r) => [r.value, r.label])), PARTIAL: 'แก้ไขบางส่วน', OUTSOURCE: 'ส่งซ่อมภายนอก',
};

/** สถานะตั๋ว — label/สีตามระบบเดิม (OPEN=ฟ้า, ICO=ม่วง, ITL=ส้ม, ITM=teal, DONE=เขียว, แดง=ปฏิเสธ/ยกเลิก) */
export const STATUS_META: Record<
  TicketStatus,
  { label: string; short: string; tone: 'blue' | 'amber' | 'purple' | 'orange' | 'cyan' | 'teal' | 'green' | 'red' | 'slate'; pending: boolean }
> = {
  OPEN: { label: 'รอหัวหน้างานอนุมัติ', short: 'คำขอใหม่', tone: 'blue', pending: true },
  MGR_WAIT: { label: 'รอหัวหน้างานอนุมัติ', short: 'รอหัวหน้า', tone: 'amber', pending: true },
  ICO_WORK: { label: 'ICO กำลังดำเนินการ', short: 'ICO ดำเนินการ', tone: 'purple', pending: true },
  ITL_WAIT: { label: 'รอ ITL ตรวจสอบ', short: 'รอ ITL', tone: 'orange', pending: true },
  ITM_WAIT: { label: 'รอ IT Manager อนุมัติ', short: 'รอ IT MGR', tone: 'cyan', pending: true },
  // IT Manager อนุมัติครบแล้ว: งานที่ต้องเปิด PR / รออะไหล่ ยังดำเนินการต่อในขั้นนี้ (ดูสถานะหน้างาน) แล้ว ICO ปิดงาน
  ICO_FINAL: { label: 'อนุมัติแล้ว · รอดำเนินการ/ปิดงาน', short: 'อนุมัติแล้ว', tone: 'teal', pending: true },
  DONE: { label: 'ปิดงานแล้ว', short: 'เสร็จสิ้น', tone: 'green', pending: false },
  REJECTED: { label: 'หัวหน้างานไม่อนุมัติ', short: 'ไม่อนุมัติ', tone: 'red', pending: false },
  CANCELLED: { label: 'ยกเลิกงาน', short: 'ยกเลิก', tone: 'slate', pending: false },
};

export const STATUS_ORDER: TicketStatus[] = [
  'OPEN', 'MGR_WAIT', 'ICO_WORK', 'ITL_WAIT', 'ITM_WAIT', 'ICO_FINAL', 'DONE', 'REJECTED', 'CANCELLED',
];

/** ขั้นตอนใน stepper (ตาม TK_STEPS ของ dashboard.js เดิม) */
export const TICKET_STEPS: { status: TicketStatus; label: string }[] = [
  { status: 'OPEN', label: 'แจ้งงาน' },
  { status: 'ICO_WORK', label: 'ICO ทำงาน' },
  { status: 'ITL_WAIT', label: 'ITL ตรวจ' },
  { status: 'ITM_WAIT', label: 'IT MGR อนุมัติ' },
  { status: 'ICO_FINAL', label: 'ดำเนินการ/ปิดงาน' },
  { status: 'DONE', label: 'เสร็จสิ้น' },
];

export const ROLE_LABEL: Record<Role, string> = {
  ICO: 'ICO',
  ITL: 'ITL (หัวหน้า ICO)',
  ITM: 'IT Manager',
  ADMIN: 'Admin (ผู้ดูแลระบบ)',
};
export const ROLE_PORTAL: Record<Role, string> = { ICO: '/ico', ITL: '/itl', ITM: '/itm', ADMIN: '/dashboard' };

/** ชื่อขั้นตอนใน tickets_log (step_name) → ป้ายภาษาไทย */
export const STEP_LABEL: Record<string, string> = {
  MANAGER_APPROVE: 'หัวหน้างาน',
  ICO_CHECK: 'ICO',
  ICT_ACTION: 'ICO/ช่าง',
  ITL_WORK: 'ITL (บันทึกงาน)',
  ITL_APPROVE: 'ITL',
  IT_MGR_APPROVE: 'IT Manager',
  WORK_STATUS: 'สถานะงาน',
};

export const LOG_STATUS_TH: Record<string, string> = {
  APPROVED: 'อนุมัติ', REJECTED: 'ปฏิเสธ', DRAFT: 'บันทึกร่าง', DONE: 'ปิดงาน', CANCELLED: 'ยกเลิก',
  BACK_TO_ICO: 'ตีกลับให้ ICO', BACK_TO_ITL: 'ตีกลับให้ ITL', DIRECT_FORWARD_ITL: 'ICO ส่งให้ ITL ทำเอง',
  COMMENT: 'คอมเมนต์', INTERNAL_NOTE: 'บันทึกภายใน', SUBMITTED: 'ส่งต่อ', WORK_STATUS: 'สถานะงาน',
};

/** work_status_master — ค่า fallback เดียวกับ WS_FALLBACK ในโค้ดเดิม (admin-ico.js) */
export const WORK_STATUS_FALLBACK: WorkStatusMaster[] = [
  { code: 'WS_DIAG', name_th: 'กำลังตรวจสอบอาการ', category: 'PROGRESS', category_th: 'กำลังดำเนินการ', icon: '🔍', color: '#2563eb', sort_order: 1 },
  { code: 'WS_REPAIR', name_th: 'กำลังซ่อม', category: 'PROGRESS', category_th: 'กำลังดำเนินการ', icon: '🔧', color: '#2563eb', sort_order: 2 },
  { code: 'WS_TEST', name_th: 'กำลังทดสอบ', category: 'PROGRESS', category_th: 'กำลังดำเนินการ', icon: '🧪', color: '#2563eb', sort_order: 3 },
  { code: 'WS_PR', name_th: 'รอเปิด PR / ขอซื้อ', category: 'PROCUREMENT', category_th: 'จัดซื้อ/จัดหา', icon: '🛒', color: '#f59e0b', sort_order: 4 },
  { code: 'WS_QUOTE', name_th: 'รอใบเสนอราคา', category: 'PROCUREMENT', category_th: 'จัดซื้อ/จัดหา', icon: '📄', color: '#f59e0b', sort_order: 4 },
  { code: 'WS_PO', name_th: 'รออนุมัติ PO', category: 'PROCUREMENT', category_th: 'จัดซื้อ/จัดหา', icon: '📝', color: '#f59e0b', sort_order: 5 },
  { code: 'WS_PART', name_th: 'รออะไหล่/เครื่อง', category: 'PROCUREMENT', category_th: 'จัดซื้อ/จัดหา', icon: '📦', color: '#f59e0b', sort_order: 6 },
  { code: 'WS_USER', name_th: 'รอผู้ใช้ตอบกลับ', category: 'WAITING', category_th: 'รอ/ค้าง', icon: '👤', color: '#8b5cf6', sort_order: 7 },
  { code: 'WS_VENDOR', name_th: 'รอผู้ขาย/ช่างนอก', category: 'WAITING', category_th: 'รอ/ค้าง', icon: '🏢', color: '#8b5cf6', sort_order: 8 },
  { code: 'WS_HOLD', name_th: 'พักงานชั่วคราว', category: 'WAITING', category_th: 'รอ/ค้าง', icon: '⏸️', color: '#8b5cf6', sort_order: 9 },
  { code: 'WS_DONE', name_th: 'ซ่อมเสร็จ', category: 'CLOSED', category_th: 'ปิดงาน', icon: '✅', color: '#16a34a', sort_order: 10 },
  { code: 'WS_REPLACE', name_th: 'เปลี่ยนเครื่องใหม่', category: 'CLOSED', category_th: 'ปิดงาน', icon: '🔄', color: '#16a34a', sort_order: 11 },
  { code: 'WS_CANCEL', name_th: 'ยกเลิกงาน', category: 'CLOSED', category_th: 'ปิดงาน', icon: '❌', color: '#6b7280', sort_order: 12 },
];

/** สถานะหน้างานที่แปลว่า "ยังรออยู่" (จัดซื้อ / รอผู้ใช้ / รอผู้ขาย / พักงาน) — ใช้แยกงานอนุมัติแล้วที่ยังปิดไม่ได้ */
export const WAITING_WS_CATEGORIES = ['PROCUREMENT', 'WAITING'];
export const WAITING_WS_CODES = WORK_STATUS_FALLBACK.filter((w) => WAITING_WS_CATEGORIES.includes(w.category)).map((w) => w.code);

export const WS_CATEGORY_ORDER = ['PROGRESS', 'PROCUREMENT', 'WAITING', 'CLOSED'] as const;
export const WS_CATEGORY_TH: Record<string, string> = {
  PROGRESS: 'กำลังดำเนินการ', PROCUREMENT: 'จัดซื้อ/จัดหา', WAITING: 'รอ/ค้าง', CLOSED: 'ปิดงาน',
};

/** แบบประเมินความพึงพอใจ — เกณฑ์คะแนนจาก survey.js (Q1=30, Q2=30, Q3=20, Q4=10, Q5=10 รวม 100) */
export const SURVEY_ITEMS = [
  { n: 1, max: 30, label: 'แก้ไขตรงตามรายการที่แจ้ง', short: 'แก้ไขตรงรายการ' },
  { n: 2, max: 30, label: 'ระยะเวลาดำเนินการ (ตรงตามเวลา)', short: 'ตรงตามเวลา' },
  { n: 3, max: 20, label: 'การอธิบาย / ให้คำแนะนำ', short: 'การอธิบาย' },
  { n: 4, max: 10, label: 'ความสุภาพ / มารยาทของเจ้าหน้าที่', short: 'ความสุภาพ' },
  { n: 5, max: 10, label: 'ความพึงพอใจโดยรวม', short: 'พึงพอใจรวม' },
] as const;
export const SURVEY_MAX_TOTAL = 100;
/** ต่ำกว่านี้ถือว่าไม่ถึง KPI (dashboard.js: SURVEY_KPI_THRESHOLD) */
export const SURVEY_KPI_THRESHOLD = 96;

export const MENTION_OPTIONS: { value: '' | Role; label: string }[] = [
  { value: '', label: '💬 ทั้งทีม (ไม่ระบุ)' },
  { value: 'ICO', label: '🎯 ถึง ICO' },
  { value: 'ITL', label: '🎯 ถึง ITL' },
  { value: 'ITM', label: '🎯 ถึง IT Manager' },
];

export const MAX_UPLOAD_MB = 10;
export const ALLOWED_UPLOAD_EXT = [
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip',
];


/** ช่องทางติดต่อแผนก ICT — แสดงในหน้าสาธารณะ (หน้าแรก / ติดตามงาน / ท้ายหน้า) */
export const ICT_CONTACT = { phoneExt: '702', label: 'แผนก ICT' } as const;

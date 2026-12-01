import Link from 'next/link';
import { Brand } from '@/components/layout/Brand';
import { ThemeToggle } from '@/components/layout/ThemeToggle';

const SCREENS = [
  { href: '/preview/portal', title: 'หน้าแจ้งงานของพนักงาน', old: '/', oldLabel: 'หน้าแรกเดิม',
    desc: 'ราวแขวนป้ายให้เลือกประเภทปัญหา และป้ายงานที่แจ้งจากเครื่องนี้พร้อมรางความคืบหน้า' },
  { href: '/preview/queue', title: 'บอร์ดงานเจ้าหน้าที่', old: '/ico', oldLabel: 'หน้างาน ICO เดิม',
    desc: 'งานที่ยังไม่ปิดแยกเป็นเลนตามขั้นตอน ป้ายขอบเหลืองคืองานด่วน กดป้ายเพื่อเปิดใบงาน' },
  { href: '/preview/dashboard', title: 'รายงานประจำเดือน', old: '/dashboard', oldLabel: 'Dashboard เดิม',
    desc: 'สรุปเดือนเป็นประโยคเดียว ตามด้วยงานค้างแต่ละขั้น งานรออนุมัติ แผนก และความพึงพอใจ' },
];

/** สารบัญหน้าทดลองดีไซน์ "ป้ายซ่อม" — หน้าเดิมทั้งหมดยังใช้งานตามปกติ */
export default function PreviewIndex() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-[var(--rule)] bg-[var(--paper)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-8"><Brand /><ThemeToggle /></div>
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-8">
        <h1 className="disp text-4xl font-bold">ลองดีไซน์ใหม่กับข้อมูลจริง</h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-2)]">
          หน้าเดิมทุกหน้ายังอยู่ครบ หน้าทดลองใช้ข้อมูลชุดเดียวกัน และปุ่มบันทึก ส่งต่อ หรืออนุมัติจะบันทึกลงระบบจริงเหมือนหน้าเดิม
          หน้าบอร์ดงานและรายงานต้องเข้าสู่ระบบเจ้าหน้าที่ก่อน
        </p>
        <ul className="mt-8 grid gap-4 md:grid-cols-3">
          {SCREENS.map((s) => (
            <li key={s.href} className="tag flex flex-col gap-3 py-5 pr-5">
              <h2 className="disp text-xl font-semibold">{s.title}</h2>
              <p className="text-[14px] leading-relaxed text-[var(--ink-2)]">{s.desc}</p>
              <span className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-2">
                <Link href={s.href} className="rounded-md bg-[var(--cobalt)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--cobalt-d)]">เปิดหน้าทดลอง</Link>
                <Link href={s.old} className="text-[13px] text-[var(--ink-2)] underline underline-offset-2">เทียบกับ{s.oldLabel}</Link>
              </span>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}

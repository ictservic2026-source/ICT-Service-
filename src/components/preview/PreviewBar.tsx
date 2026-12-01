import Link from 'next/link';

/** แถบบอกว่ากำลังดูดีไซน์ทดลอง — ใช้ข้อมูลจริง และมีลิงก์กลับหน้าเดิม */
export function PreviewBar({ back, backLabel }: { back: string; backLabel: string }) {
  return (
    <p className="no-print mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-l-4 border-[var(--signal)] bg-[var(--signal-pale)] py-1.5 pr-3 pl-3 text-[13px] text-[var(--signal-ink)]">
      <span className="flex-1"><b className="font-semibold">หน้าทดลองดีไซน์</b> ข้อมูลเป็นของจริง ปุ่มบันทึก ส่งต่อ และอนุมัติจะบันทึกลงระบบเหมือนหน้าเดิม</span>
      <Link href="/preview" className="font-medium underline underline-offset-2">หน้าทดลองอื่น</Link>
      <Link href={back} className="font-medium underline underline-offset-2">กลับไป{backLabel}</Link>
    </p>
  );
}

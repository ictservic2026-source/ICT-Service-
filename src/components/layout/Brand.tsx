import Image from 'next/image';
import Link from 'next/link';
import clsx from 'clsx';

/**
 * โลโก้ NISSEI + ชื่อระบบ
 * ไฟล์โลโก้เป็น PNG พื้นหลังใส สีน้ำเงิน #0531BE — บนพื้นเข้ม (light = true หรือธีมมืด)
 * ใช้ฟิลเตอร์ทำให้เป็นสีขาวแทน เพราะยังไม่มีไฟล์โลโก้เวอร์ชันสีขาว
 */
export function Brand({ href = '/', compact, light }: { href?: string; compact?: boolean; light?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-2.5" aria-label="ICT Service Desk หน้าแรก">
      <Image
        src="/nissei-logo.png"
        alt="NISSEI TRADING (THAILAND)"
        width={123}
        height={42}
        priority
        className={clsx('h-7 w-auto', light ? 'brightness-0 invert' : 'dark:brightness-0 dark:invert')}
      />
      {!compact && (
        <span className="border-l border-line pl-2.5 leading-tight">
          <span className={clsx('block text-[15px] font-semibold', light ? 'text-white' : 'text-ink')}>ICT Service Desk</span>
          <span className={clsx('block text-xs', light ? 'text-slate-400' : 'text-sub')}>NISSEI TRADING (THAILAND)</span>
        </span>
      )}
    </Link>
  );
}

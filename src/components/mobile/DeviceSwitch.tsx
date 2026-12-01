'use client';
import { useSyncExternalStore } from 'react';

/** จอมือถือแนวตั้ง (กว้างไม่เกิน 767px) — ตรงกับ breakpoint `md` ของ Tailwind */
export const MOBILE_QUERY = '(max-width: 767px)';

function subscribe(cb: () => void) {
  const mq = window.matchMedia(MOBILE_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/** true = มือถือ · false = คอม/แท็บเล็ต · null = ยังไม่รู้ (ตอน render ฝั่งเซิร์ฟเวอร์/ก่อน hydrate) */
export function useIsMobile(): boolean | null {
  return useSyncExternalStore(subscribe, () => window.matchMedia(MOBILE_QUERY).matches, () => null);
}

/**
 * เลือก UI ตามขนาดจอ: มือถือใช้ `mobile` · คอมใช้ `desktop` (หน้าคอมเดิมไม่ถูกแตะ)
 * ก่อน hydrate ยังไม่รู้ขนาดจอ → แสดงทั้งสองชุดแต่ซ่อนด้วย CSS ตาม breakpoint (ไม่กระพริบ)
 * หลัง hydrate เหลือชุดเดียว (key คงที่ → ชุดที่เหลือไม่ถูก mount ใหม่)
 */
export function DeviceSwitch({ mobile, desktop }: { mobile: React.ReactNode; desktop: React.ReactNode }) {
  const m = useIsMobile();
  return (
    <>
      {m !== true && <div key="d" className={m === null ? 'contents max-md:hidden' : 'contents'}>{desktop}</div>}
      {m !== false && <div key="m" className={m === null ? 'contents md:hidden' : 'contents'}>{mobile}</div>}
    </>
  );
}

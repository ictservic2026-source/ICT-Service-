'use client';
import { Suspense } from 'react';
import { PortalPage, type StatCard } from '@/components/portal/PortalPage';
import { PageLoading } from '@/components/ui/Spinner';

const STATUSES = ['ICO_WORK','ITL_WAIT','ITM_WAIT','ICO_FINAL','DONE','CANCELLED','REJECTED','OPEN','MGR_WAIT'];
const CARDS: StatCard[] = [
  { key: 'todo', label: 'กำลังทำ', tone: '', todo: true, holdWhenWaiting: true, next: 'บันทึกงาน', test: (t, d) => t.status === 'ICO_WORK' && !d.bounced },
  { key: 'bounce', label: 'ถูกตีกลับ', tone: '', todo: true, next: 'แก้ไขแล้วส่งใหม่', test: (_t, d) => d.bounced },
  { key: 'final', label: 'รอปิดงาน', tone: '', todo: true, holdWhenWaiting: true, next: 'ปิดงาน', test: (t) => t.status === 'ICO_FINAL' },
  { key: 'waiting', label: 'รอของ / PR', tone: '', next: 'อัปเดตสถานะ', test: (t, d) => (t.status === 'ICO_WORK' || t.status === 'ICO_FINAL') && !!d.waiting },
  { key: 'mgr', label: 'รอหัวหน้างาน', tone: '', next: 'รอหัวหน้าอนุมัติ', test: (t) => t.status === 'OPEN' || t.status === 'MGR_WAIT' },
  { key: 'others', label: 'รอ ITL / IT MGR', tone: '', next: 'ดูอย่างเดียว', test: (t) => t.status === 'ITL_WAIT' || t.status === 'ITM_WAIT' },
  { key: 'done', label: 'เสร็จสิ้น', tone: '', test: (t) => t.status === 'DONE' },
];

export default function ICOPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PortalPage role="ICO" roles={["ICO","ADMIN"]} showCost title="งานของฉัน (ICO)" subtitle="รับงาน บันทึกงาน ส่งต่อ ITL และปิดงาน" listStatuses={STATUSES} withOverview cards={CARDS} />
    </Suspense>
  );
}

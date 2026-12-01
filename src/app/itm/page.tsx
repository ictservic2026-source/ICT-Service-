'use client';
import { Suspense } from 'react';
import { PortalPage, type StatCard } from '@/components/portal/PortalPage';
import { PageLoading } from '@/components/ui/Spinner';

const STATUSES = ['ITM_WAIT','ICO_FINAL','DONE','CANCELLED'];
const CARDS: StatCard[] = [
  { key: 'pending', label: 'รออนุมัติ', tone: '', todo: true, next: 'อนุมัติ', test: (t) => t.status === 'ITM_WAIT' },
  { key: 'final', label: 'อนุมัติแล้ว รอปิดงาน', tone: '', test: (t) => t.status === 'ICO_FINAL' },
  { key: 'bounce', label: 'ตีกลับแล้ว', tone: '', next: 'รอแก้ไข', test: (_t, d) => d.bounced },
  { key: 'done', label: 'เสร็จสิ้น', tone: '', test: (t) => t.status === 'DONE' },
  { key: 'cancel', label: 'ยกเลิก', tone: '', test: (t) => t.status === 'CANCELLED' },
];

export default function ITMPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PortalPage role="ITM" roles={['ITM','ADMIN']} title="รออนุมัติ (IT Manager)" subtitle="พิจารณาอนุมัติ ยกเลิก หรือตีกลับ" listStatuses={STATUSES} includeBounced showCost cards={CARDS} />
    </Suspense>
  );
}

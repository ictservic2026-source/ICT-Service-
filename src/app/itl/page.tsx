'use client';
import { Suspense } from 'react';
import { PortalPage, type StatCard } from '@/components/portal/PortalPage';
import { PageLoading } from '@/components/ui/Spinner';

const STATUSES = ['ITL_WAIT','ITM_WAIT','DONE','ICO_WORK','ICO_FINAL','CANCELLED'];
const CARDS: StatCard[] = [
  { key: 'pending', label: 'รอตรวจ', tone: '', todo: true, next: 'ตรวจ', test: (t) => t.status === 'ITL_WAIT' && t.work_owner !== 'ITL' },
  { key: 'direct', label: 'ส่งตรงถึงฉัน', tone: '', todo: true, next: 'บันทึกงาน', test: (t) => t.status === 'ITL_WAIT' && t.work_owner === 'ITL' },
  { key: 'itm', label: 'ส่ง IT MGR แล้ว', tone: '', next: 'รอ IT MGR', test: (t) => t.status === 'ITM_WAIT' },
  { key: 'back', label: 'ตีกลับ ICO', tone: '', next: 'รอ ICO แก้ไข', test: (t) => t.itl_status === 'BACK_TO_ICO' && t.status === 'ICO_WORK' },
  { key: 'ico', label: 'ICO กำลังทำ', tone: '', next: 'ดูอย่างเดียว', test: (t) => t.status === 'ICO_WORK' && t.itl_status !== 'BACK_TO_ICO' },
  { key: 'final', label: 'อนุมัติแล้ว', tone: '', test: (t) => t.status === 'ICO_FINAL' },
  { key: 'done', label: 'เสร็จสิ้น', tone: '', test: (t) => t.status === 'DONE' },
];

export default function ITLPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PortalPage role="ITL" roles={['ITL','ADMIN']} title="งานรอตรวจ (ITL)" subtitle="ตรวจงานที่ ICO ส่งต่อ อนุมัติหรือตีกลับ และทำงานที่ส่งตรงถึง ITL" listStatuses={STATUSES} cards={CARDS} />
    </Suspense>
  );
}

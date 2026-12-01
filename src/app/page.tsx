import Link from 'next/link';
import { LogIn, Phone, Search } from 'lucide-react';
import { PublicShell } from '@/components/layout/PublicShell';
import { TrackLookup } from '@/components/portal/TrackLookup';
import { RequestForm } from '@/components/request/RequestForm';
import { ICT_CONTACT } from '@/lib/constants';
import { AFTER_SUBMIT_STEPS as STEPS } from '@/components/request/steps';
import { DeviceSwitch } from '@/components/mobile/DeviceSwitch';
import { MobileHome } from '@/components/mobile/MobileHome';


/**
 * หน้าแรกสาธารณะ — เปิดมาเจอฟอร์มแจ้งปัญหาทันที (ไม่ต้องเข้าสู่ระบบ)
 * จอคอม (กว้าง ≥1024 สูง ≥640) พอดีหนึ่งจอ ไม่ต้องเลื่อน (PublicShell fit) · มือถือ/จอเตี้ยเลื่อนได้ตามปกติ
 * มือถือ (กว้าง ≤767px) ใช้ MobileHome แยกต่างหาก — หน้าคอมด้านล่างเหมือนเดิม
 * ไม่แสดงประวัติงาน: ดูสถานะได้ด้วยเลขที่งาน + อีเมลที่ใช้แจ้งเท่านั้น · "/request" ใช้หน้านี้หน้าเดียวกัน
 */
export default function HomePage() {
  return <DeviceSwitch mobile={<MobileHome />} desktop={<DesktopHome />} />;
}

function DesktopHome() {
  return (
    <PublicShell
      fit
      wide
      right={
        <Link href="/login" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-pale px-3 text-sm font-medium text-brand-d hover:bg-brand-line/60">
          <LogIn className="size-4" aria-hidden />เจ้าหน้าที่ IT
        </Link>
      }
    >
      <div className="mx-auto my-auto grid w-full max-w-6xl items-start gap-4 px-4 py-3 sm:px-6 lg:grid-cols-[minmax(0,1fr)_290px]" data-testid="landing">
        <section className="rounded-3xl border border-line bg-surface p-5 shadow-card sm:px-6 sm:py-5" aria-label="ฟอร์มแจ้งปัญหา">
          <RequestForm />
        </section>

        <aside className="flex flex-col gap-4">
          <section id="check" className="rounded-3xl border border-line bg-surface p-5 shadow-card" data-testid="landing-track" aria-labelledby="check-h">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-brand-pale text-brand-d"><Search className="size-[18px]" aria-hidden /></span>
              <div>
                <h2 id="check-h" className="text-base leading-tight font-bold text-ink">เช็กสถานะงาน</h2>
                <p className="text-xs text-sub">ใช้เลขที่งาน + อีเมลที่ใช้แจ้ง</p>
              </div>
            </div>
            <TrackLookup />
          </section>

          <a href={`tel:${ICT_CONTACT.phoneExt}`} className="flex items-center gap-3 rounded-3xl border border-line bg-surface px-5 py-4 shadow-card transition hover:border-brand-line" data-testid="ict-contact">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[var(--teal-bg)] text-[var(--teal-fg)]"><Phone className="size-5" aria-hidden /></span>
            <span className="text-sm leading-snug">
              <span className="block text-sub">เรื่องด่วน ติดต่อ{ICT_CONTACT.label}</span>
              <span className="block text-lg font-bold text-ink">โทร <span className="num">{ICT_CONTACT.phoneExt}</span></span>
            </span>
          </a>

          <section className="rounded-3xl border border-line bg-surface px-5 py-4 shadow-card" aria-labelledby="how-h">
            <h2 id="how-h" className="mb-3 text-sm font-bold text-ink">หลังกดส่งแล้วเป็นอย่างไร</h2>
            <ol className="space-y-2.5">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-2.5">
                  <span className="num mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-pale text-[11px] font-bold text-brand-d">{i + 1}</span>
                  <span className="text-[13px] leading-snug">
                    <span className="block font-semibold text-ink">{s.title}</span>
                    <span className="text-sub">{s.desc}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </PublicShell>
  );
}

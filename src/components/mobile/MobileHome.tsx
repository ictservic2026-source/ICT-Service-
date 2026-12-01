'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import clsx from 'clsx';
import { ClipboardPen, LogIn, Phone, Search } from 'lucide-react';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { TrackLookup } from '@/components/portal/TrackLookup';
import { AFTER_SUBMIT_STEPS } from '@/components/request/steps';
import { ICT_CONTACT } from '@/lib/constants';
import { MobileRequestForm } from './MobileRequestForm';

type Tab = 'request' | 'check';

/**
 * หน้าแรกแบบมือถือ: แท็บ "แจ้งปัญหา" (ฟอร์มทีละขั้น) | "เช็กสถานะ" (เลขที่งาน + อีเมล)
 * เปิดด้วย /#check จะเข้าแท็บเช็กสถานะเลย
 */
export function MobileHome() {
  const [tab, setTab] = useState<Tab>('request');
  useEffect(() => { if (window.location.hash === '#check') setTab('check'); }, []);

  return (
    <div className="flex min-h-dvh flex-col bg-bg" data-testid="m-landing">
      <DemoBanner />
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="flex h-14 items-center gap-2 px-4">
          <Link href="/" className="flex min-w-0 flex-1 items-center gap-2" aria-label="ICT Service Desk หน้าแรก">
            <Image src="/nissei-logo.png" alt="NISSEI" width={123} height={42} priority className="h-6 w-auto dark:brightness-0 dark:invert" />
            <span className="truncate border-l border-line pl-2 text-[15px] font-semibold text-ink">ICT Service Desk</span>
          </Link>
          <a href={`tel:${ICT_CONTACT.phoneExt}`} aria-label={`โทร ${ICT_CONTACT.label} ${ICT_CONTACT.phoneExt}`} data-testid="m-call"
            className="flex h-10 items-center gap-1.5 rounded-xl bg-[var(--teal-bg)] px-3 text-sm font-semibold text-[var(--teal-fg)]">
            <Phone className="size-4" aria-hidden /><span className="num">{ICT_CONTACT.phoneExt}</span>
          </a>
          <Link href="/login" aria-label="เข้าสู่ระบบเจ้าหน้าที่ IT" className="grid size-10 place-items-center rounded-xl bg-brand-pale text-brand-d">
            <LogIn className="size-[18px]" aria-hidden />
          </Link>
        </div>
        <div role="tablist" aria-label="เมนูหน้าแรก" className="mx-4 mb-2.5 grid grid-cols-2 rounded-xl bg-surface-3 p-1">
          {([['request', 'แจ้งปัญหา', ClipboardPen], ['check', 'เช็กสถานะ', Search]] as const).map(([k, label, Icon]) => (
            <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`m-tab-${k}`}
              className={clsx('flex h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition',
                tab === k ? 'bg-surface text-brand-d shadow-card' : 'text-sub')}>
              <Icon className="size-4" aria-hidden />{label}
            </button>
          ))}
        </div>
      </header>

      {tab === 'request' ? <MobileRequestForm /> : (
        <main className="flex flex-col gap-4 px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] [&_input]:h-12! [&_input]:text-base! [&_button[type=submit]]:h-12!">
          <section className="rounded-2xl border border-line bg-surface p-4 shadow-card" aria-labelledby="m-check-h">
            <h1 id="m-check-h" className="text-lg font-bold text-ink">เช็กสถานะงาน</h1>
            <p className="text-sm text-sub">ใช้เลขที่งานที่ได้ตอนแจ้ง และอีเมลที่ใช้แจ้ง</p>
            <TrackLookup />
          </section>

          <a href={`tel:${ICT_CONTACT.phoneExt}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-card active:bg-surface-2">
            <span className="grid size-11 place-items-center rounded-xl bg-[var(--teal-bg)] text-[var(--teal-fg)]"><Phone className="size-5" aria-hidden /></span>
            <span className="text-sm leading-snug">
              <span className="block text-sub">เรื่องด่วน ติดต่อ{ICT_CONTACT.label}</span>
              <span className="block text-lg font-bold text-ink">โทร <span className="num">{ICT_CONTACT.phoneExt}</span></span>
            </span>
          </a>

          <section className="rounded-2xl border border-line bg-surface px-4 py-4 shadow-card" aria-labelledby="m-how-h">
            <h2 id="m-how-h" className="mb-3 text-sm font-bold text-ink">หลังกดส่งแล้วเป็นอย่างไร</h2>
            <ol className="space-y-3">
              {AFTER_SUBMIT_STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-2.5">
                  <span className="num mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-brand-pale text-xs font-bold text-brand-d">{i + 1}</span>
                  <span className="text-sm leading-snug">
                    <span className="block font-semibold text-ink">{s.title}</span>
                    <span className="text-sub">{s.desc}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <p className="pt-2 text-center text-xs text-mute">© NISSEI TRADING (THAILAND) CO., LTD.</p>
        </main>
      )}
    </div>
  );
}

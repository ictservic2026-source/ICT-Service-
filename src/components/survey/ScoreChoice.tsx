'use client';
import clsx from 'clsx';
import { useId } from 'react';

/** ระดับความพึงพอใจ 1–5 — ป้ายกำกับใช้ตอนอ่านให้ screen reader และใต้ปุ่มสุดขอบ */
export const SCORE_LEVELS = [
  { v: 1, label: 'ควรปรับปรุง' },
  { v: 2, label: 'พอใช้' },
  { v: 3, label: 'ปานกลาง' },
  { v: 4, label: 'ดี' },
  { v: 5, label: 'ดีมาก' },
] as const;

/** ระดับ 1–5 → คะแนนจริงของข้อนั้น (ข้อเต็ม 30 เลือก 4 = 24 คะแนน) */
export const levelToScore = (level: number, max: number) => Math.round((max * level) / 5);

/** คะแนนจริง → ระดับที่เลือกไว้ (0 = ยังไม่ได้เลือก) */
export const scoreToLevel = (score: number, max: number) => (score > 0 ? Math.round((score * 5) / max) : 0);

export function scoreHint(r: number): { text: string; color: string } {
  if (r === 0) return { text: 'ยังไม่ได้ให้คะแนน', color: 'var(--mute)' };
  if (r <= 0.2) return { text: 'ควรปรับปรุงอย่างเร่งด่วน', color: 'var(--err)' };
  if (r <= 0.4) return { text: 'ต่ำกว่าความคาดหวัง', color: '#EA580C' };
  if (r <= 0.6) return { text: 'พอใช้ได้', color: 'var(--warn)' };
  if (r <= 0.8) return { text: 'ดี', color: '#65A30D' };
  return { text: 'ดีมาก', color: 'var(--ok)' };
}

/**
 * ให้คะแนนรายข้อด้วยปุ่ม 1–5 (แทนแถบเลื่อนเดิม)
 * ปุ่มใหญ่กดง่ายบนมือถือ และยังเก็บคะแนนเต็มของแต่ละข้อ (30/30/20/10/10) เหมือนเดิม
 */
export function ScoreChoice({ n, label, max, value, onChange }: {
  n: number; label: string; max: number; value: number; onChange: (v: number) => void;
}) {
  const id = useId();
  const level = scoreToLevel(value, max);
  const h = scoreHint(value / max);
  return (
    <fieldset className={clsx('rounded-xl border p-4 transition', value > 0 ? 'border-brand-line bg-surface' : 'border-line bg-surface-2')} data-testid={`score-${n}`}>
      <legend className="flex items-center gap-2 px-1 text-[15px] font-medium">
        <span className="num flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-pale text-sm font-semibold text-brand-d">{n}</span>
        {label}
      </legend>
      <div className="mt-1 grid grid-cols-5 gap-1.5" role="group" aria-labelledby={id}>
        {SCORE_LEVELS.map((s) => {
          const on = level === s.v;
          return (
            <button key={s.v} type="button" aria-pressed={on} aria-label={`${label}: ${s.label} (${s.v} จาก 5)`}
              data-testid={`score-${n}-${s.v}`} onClick={() => onChange(levelToScore(s.v, max))}
              className={clsx('min-h-[52px] rounded-xl border-2 text-lg font-bold transition',
                on ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-ink hover:border-brand')}>
              {s.v}
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[11px] text-mute">
        <span>{SCORE_LEVELS[0].label}</span>
        <span className="num" data-testid={`score-val-${n}`} style={{ color: value ? h.color : undefined }}>
          {value > 0 ? `${h.text} · ${value}/${max} คะแนน` : `เลือกระดับความพึงพอใจ (เต็ม ${max} คะแนน)`}
        </span>
        <span>{SCORE_LEVELS[4].label}</span>
      </div>
      <span id={id} className="sr-only">{label} ให้คะแนน 1 ถึง 5</span>
    </fieldset>
  );
}

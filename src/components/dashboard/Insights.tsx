'use client';

import clsx from 'clsx';
import { MONTH_SHORT, fmtBaht } from '@/lib/utils/format';
import type { MonthRow } from '@/lib/analytics/dashboard';

/** แถบแนวนอนพร้อมค่าที่อ่านเป็นข้อความ (ใช้กับค่าใช้จ่าย / คะแนน / จำนวน) */
export function ValueBars({ rows, unit, color = 'var(--brand)', onPick, active }: {
  rows: { key: string; label: string; sub?: string; value: number; text: string }[];
  unit?: string; color?: string; onPick?: (k: string) => void; active?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-6 text-center text-xs text-mute">ไม่มีข้อมูลตามตัวกรอง</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const on = !!active && active === r.key;
        const body = (
          <>
            <span className="mb-1 flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 truncate">{r.label}{r.sub && <span className="text-mute"> · {r.sub}</span>}</span>
              <b className="num shrink-0">{r.text}{unit && <span className="font-normal text-mute"> {unit}</span>}</b>
            </span>
            <span className="block h-2 rounded-full bg-surface-3"><span className="block h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: color }} /></span>
          </>
        );
        return (
          <li key={r.key}>
            {onPick
              ? <button type="button" onClick={() => onPick(on ? '' : r.key)} aria-pressed={on} className={clsx('block w-full rounded-lg px-1 py-0.5 text-left transition hover:bg-surface-2', on && 'bg-brand-pale')}>{body}</button>
              : <div className="px-1 py-0.5">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** ตารางความร้อน แผนก × เดือน — สีเข้ม = แจ้งมาก */
export function DeptMonthHeat({ months, rows, onPickDept, onPickMonth, activeDept }: {
  months: MonthRow[];
  rows: { dept: string; cells: number[]; total: number }[];
  onPickDept?: (d: string) => void; onPickMonth?: (key: string) => void; activeDept?: string;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => r.cells));
  if (!rows.length) return <p className="py-6 text-center text-xs text-mute">ไม่มีข้อมูลตามตัวกรอง</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-separate border-spacing-0.5 text-xs">
        <thead>
          <tr className="text-mute">
            <th scope="col" className="px-2 py-1 text-left font-medium">แผนก</th>
            {months.map((m) => (
              <th key={m.key} scope="col" className="px-1 py-1 font-medium">
                {onPickMonth
                  ? <button type="button" onClick={() => onPickMonth(m.key)} className="rounded px-1 hover:bg-surface-2">{MONTH_SHORT[m.m]}</button>
                  : MONTH_SHORT[m.m]}
              </th>
            ))}
            <th scope="col" className="px-2 py-1 text-right font-medium">รวม</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.dept}>
              <th scope="row" className={clsx('max-w-[140px] truncate px-2 py-1 text-left font-medium', activeDept === r.dept && 'text-brand-d')}>
                {onPickDept
                  ? <button type="button" onClick={() => onPickDept(activeDept === r.dept ? '' : r.dept)} className="max-w-full truncate rounded px-1 hover:bg-surface-2">{r.dept}</button>
                  : r.dept}
              </th>
              {r.cells.map((n, i) => (
                <td key={months[i].key} title={`${r.dept} · ${MONTH_SHORT[months[i].m]} ${months[i].y + 543}: ${n} รายการ`}
                  className="h-8 rounded text-center font-semibold"
                  style={n ? { background: `color-mix(in srgb, var(--brand) ${Math.round(12 + (88 * n) / max)}%, transparent)`, color: n / max > 0.55 ? 'var(--on-brand)' : 'var(--ink)' } : { background: 'var(--surface-3)' }}>
                  {n || ''}
                </td>
              ))}
              <td className="num px-2 py-1 text-right font-bold">{r.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** แท่งค่าใช้จ่ายรายเดือน */
export function CostByMonth({ rows, onPick }: { rows: { key: string; m: number; y: number; cost: number }[]; onPick?: (k: string) => void }) {
  const H = 130, max = Math.max(1, ...rows.map((r) => r.cost));
  return (
    <div className="flex items-end gap-1.5 overflow-x-auto pt-2 pb-1" role="img" aria-label="ค่าใช้จ่ายรายเดือน">
      {rows.map((r) => (
        <button key={r.key} type="button" disabled={!onPick} onClick={() => onPick?.(r.key)} title={`${MONTH_SHORT[r.m]} ${r.y + 543}: ${fmtBaht(r.cost)} บาท`}
          aria-label={`กรองเดือน ${MONTH_SHORT[r.m]} ${r.y + 543} (${fmtBaht(r.cost)} บาท)`}
          className={clsx('flex min-w-[40px] flex-1 flex-col items-center gap-1 rounded-lg px-0.5', onPick && 'cursor-pointer hover:bg-surface-2')}>
          <span className="num text-[10px] text-mute">{r.cost ? fmtBaht(r.cost) : ''}</span>
          <div className="flex w-full items-end" style={{ height: H }}>
            <div className="w-full rounded-t bg-brand" style={{ height: Math.max(r.cost ? 3 : 0, Math.round((r.cost / max) * H)) }} />
          </div>
          <span className="text-[10px] text-mute">{MONTH_SHORT[r.m]}</span>
        </button>
      ))}
    </div>
  );
}

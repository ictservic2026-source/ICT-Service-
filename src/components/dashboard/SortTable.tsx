'use client';

import { useMemo, useState } from 'react';
import clsx from 'clsx';

/**
 * ตัวช่วยทำตารางที่กดหัวคอลัมน์เพื่อเรียงได้ — ใช้ร่วมกันทุกตารางบน Dashboard
 * แยกเป็น hook + หัวตาราง เพื่อให้แต่ละตารางยังจัดรูปแถวเองได้ (บางตารางมีแถวกดเปิดงาน บางตารางมีปุ่มในเซลล์)
 */
export interface SortCol<T> {
  key: string;
  label: string;
  /** ค่าใช้เรียง — ไม่ใส่ = คอลัมน์นี้กดเรียงไม่ได้ */
  sortBy?: (r: T) => string | number | null | undefined;
  align?: 'left' | 'right';
  /** เริ่มเรียงจากมาก→น้อย (ตัวเลข/วันที่) หรือ น้อย→มาก (ตัวอักษร) */
  desc?: boolean;
  /** คลาสของ <th> เช่น ระยะขอบ */
  cls?: string;
}

export interface SortState { key: string; desc: boolean }

export function useTableSort<T>(cols: SortCol<T>[], initial: SortState) {
  const [sort, setSort] = useState<SortState>(initial);

  const pick = (key: string) => {
    const col = cols.find((c) => c.key === key);
    if (!col?.sortBy) return;
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: col.desc ?? false }));
  };

  /** เรียงแถวตามคอลัมน์ที่เลือก (ค่าว่างไปท้ายเสมอ ไม่ว่าจะเรียงทางไหน) */
  const sortRows = (rows: T[]) => {
    const col = cols.find((c) => c.key === sort.key);
    if (!col?.sortBy) return rows;
    const dir = sort.desc ? -1 : 1;
    return [...rows].sort((a, b) => {
      const x = col.sortBy!(a), y = col.sortBy!(b);
      const ex = x == null || x === '', ey = y == null || y === '';
      if (ex || ey) return ex && ey ? 0 : ex ? 1 : -1;
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'th');
      return cmp * dir;
    });
  };

  return { sort, pick, sortRows };
}

export function SortHead<T>({ cols, sort, pick, sticky = true, testId }: {
  cols: SortCol<T>[]; sort: SortState; pick: (k: string) => void; sticky?: boolean; testId?: string;
}) {
  return (
    <thead className={clsx('bg-surface-2 text-sub', sticky && 'sticky top-0 z-10')}>
      <tr>
        {cols.map((col) => {
          const on = sort.key === col.key;
          const right = col.align === 'right';
          return (
            <th key={col.key} scope="col" aria-sort={!col.sortBy ? undefined : on ? (sort.desc ? 'descending' : 'ascending') : 'none'}
              className={clsx('py-0 font-medium', col.cls ?? 'px-3', right ? 'text-right' : 'text-left')}>
              {col.sortBy ? (
                <button type="button" onClick={() => pick(col.key)} data-testid={testId && `${testId}-sort-${col.key}`}
                  className={clsx('inline-flex h-9 items-center gap-1 whitespace-nowrap hover:text-brand-d', on && 'font-semibold text-brand-d')}>
                  {col.label}
                  <span aria-hidden className={clsx('text-[10px]', !on && 'opacity-30')}>{on && !sort.desc ? '▲' : '▼'}</span>
                </button>
              ) : <span className="inline-flex h-9 items-center whitespace-nowrap">{col.label}</span>}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

/** ใช้เมื่ออยากได้ตารางสำเร็จรูป (แถวเรียบๆ ไม่มีปุ่มในเซลล์) */
export function SortTable<T>({ rows, cols, initial, cell, rowKey, rowCls, onRowClick, minWidth = 480, testId }: {
  rows: T[]; cols: SortCol<T>[]; initial: SortState;
  cell: (r: T, col: SortCol<T>) => React.ReactNode;
  rowKey: (r: T) => string; rowCls?: (r: T) => string; onRowClick?: (r: T) => void;
  minWidth?: number; testId?: string;
}) {
  const { sort, pick, sortRows } = useTableSort(cols, initial);
  const sorted = useMemo(() => sortRows(rows), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <table className="w-full text-xs" style={{ minWidth }} data-testid={testId}>
      <SortHead cols={cols} sort={sort} pick={pick} testId={testId} />
      <tbody>
        {sorted.map((r) => (
          <tr key={rowKey(r)} className={clsx('border-t border-line/70', rowCls?.(r), onRowClick && 'cursor-pointer hover:bg-brand-pale/60')}
            tabIndex={onRowClick ? 0 : undefined}
            onClick={onRowClick ? () => onRowClick(r) : undefined}
            onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined}>
            {cols.map((col) => (
              <td key={col.key} className={clsx('py-1.5', col.cls ?? 'px-3', col.align === 'right' && 'num text-right')}>{cell(r, col)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

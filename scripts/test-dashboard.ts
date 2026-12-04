/**
 * ตรวจชั้นวิเคราะห์ของ Dashboard ด้วยข้อมูลจำลอง (ไม่แตะฐานข้อมูลจริง)
 *   npx tsx scripts/test-dashboard.ts
 *
 * เน้นสิ่งที่พังเงียบได้: ตัวกรอง (ค้นหา / แผนก / ผู้รับผิดชอบ / เดือน) ต้องมีผลกับทุกตัวเลขบนหน้า
 * และยอดรวมของการ์ดต้องตรงกับรายการที่ตารางแสดงจริง
 */
import { buildSeed } from '../src/lib/mock/seed';
import {
  buildDashData, costSummary, defaultFilter, deptBars, groupCounts, headlineCounts, makeCtx, monthRows,
  queueRows, satisfaction, searchText, staffOf, svTrack, type DashFilter,
} from '../src/lib/analytics/dashboard';

let pass = 0;
const fails: string[] = [];
const ok = (cond: boolean, name: string) => { if (cond) pass++; else fails.push(name); };
const eq = (a: unknown, b: unknown, name: string) => ok(Object.is(a, b), `${name} (ได้ ${String(a)} ควรเป็น ${String(b)})`);

const db = buildSeed();
const data = buildDashData(db.tickets, db.services, db.logs, db.surveys);
const all: DashFilter = { ...defaultFilter(), mode: 'all' };
const ctx = (p: Partial<DashFilter> = {}) => makeCtx(data, { ...all, ...p });

ok(data.tickets.length > 20, 'ข้อมูลจำลองมีงานพอให้ทดสอบ');

// ───── ตัวเลขหลักต้องบวกกันลงตัว
{
  const c = ctx();
  const h = headlineCounts(c);
  const g = groupCounts(c);
  eq(h.total, c.data.length, 'คำขอในช่วงนี้ = จำนวนงานที่ผ่านตัวกรอง');
  eq(h.pending + h.done + h.voided, h.total, 'ค้าง + ปิดแล้ว + ไม่อนุมัติ/ยกเลิก = ทั้งหมด');
  eq(g.done, h.done, 'กลุ่ม done ตรงกับตัวเลขปิดงาน');
  eq(queueRows(c, '').length, h.total, 'ตารางงาน (ทุกสถานะ) เท่ากับยอดรวม');
  eq(queueRows(c, 'done').length, h.done, 'ตารางงาน (ปิดแล้ว) เท่ากับยอดปิดงาน');
  eq(queueRows(c, 'pending').length, h.pending, 'ตารางงาน (ค้าง) เท่ากับยอดค้าง');
}

// ───── ค้นหา: ต้องกรองทุกตัวเลข ไม่ใช่แค่ตาราง
{
  // เลขที่งานบางเลขเป็นคำนำหน้าของอีกเลข (…-1 กับ …-10) การค้นหาแบบ substring จึงเจอมากกว่าหนึ่งได้
  const t0 = data.tickets[0];
  const hitsOf = (q: string) => data.tickets.filter((t) => searchText(t).includes(q.trim().toLowerCase())).length;
  const c = ctx({ q: t0.ticket_no });
  eq(queueRows(c, '').length, hitsOf(t0.ticket_no), 'ค้นหาด้วยเลขที่งานได้ครบตามที่ตรง');
  ok(queueRows(c, '').some((t) => t.ticket_no === t0.ticket_no), 'ผลค้นหามีงานที่ค้น');
  eq(headlineCounts(c).total, hitsOf(t0.ticket_no), 'การ์ดตัวเลขหลักขยับตามคำค้นด้วย');
  const uniq = data.tickets.find((t) => hitsOf(t.ticket_no) === 1)!;
  eq(queueRows(ctx({ q: uniq.ticket_no }), '').length, 1, 'ค้นหาเลขที่งานที่ไม่ซ้ำได้รายการเดียว');

  const dept = data.tickets[0].department;
  const expect = data.tickets.filter((t) => searchText(t).includes(dept.toLowerCase())).length;
  eq(headlineCounts(ctx({ q: dept })).total, expect, 'ค้นหาด้วยชื่อแผนก');
  eq(headlineCounts(ctx({ q: 'ไม่มีคำนี้แน่นอน' })).total, 0, 'คำค้นที่ไม่มีให้ผลว่าง');
  eq(headlineCounts(ctx({ q: `  ${uniq.ticket_no}  ` })).total, 1, 'คำค้นตัดช่องว่างหัวท้าย');
}

// ───── ตัวกรองแผนก / ผู้รับผิดชอบ
{
  const top = deptBars(ctx()).rows[0];
  const c = ctx({ dept: top.k });
  ok(c.data.every((t) => t.department === top.k), 'กรองแผนกแล้วเหลือเฉพาะแผนกนั้น');
  eq(c.data.length, top.n, 'จำนวนที่กรองตรงกับแท่งกราฟแผนก');

  const staff = staffOf(data)[0];
  const cs = ctx({ staff });
  ok(cs.data.length > 0, 'มีงานของเจ้าหน้าที่คนแรกให้ทดสอบ');
  ok(cs.data.every((t) => t.staff_name === staff), 'กรองผู้รับผิดชอบแล้วเหลือเฉพาะงานของคนนั้น');
  ok(cs.data.length < data.tickets.length, 'กรองผู้รับผิดชอบแล้วรายการลดลงจริง');
}

// ───── ค่าใช้จ่าย: ยอดรวมต้องตรงกับรายการที่นับได้เอง และขยับตามตัวกรอง
{
  const c = ctx();
  const sum = costSummary(c);
  const inScope = new Set(c.data.map((t) => t.ticket_no));
  const manual = data.services
    .filter((s) => Number(s.repair_cost) > 0 && inScope.has(s.ticket_no))
    .reduce((a, s) => a + Number(s.repair_cost), 0);
  eq(Math.round(sum.total), Math.round(manual), 'ยอดค่าใช้จ่ายรวมตรงกับผลรวมของรายการ');
  eq(Math.round(sum.ico + sum.itl), Math.round(sum.total), 'ยอด ICO + Direct ITL = ยอดรวม');

  const paid = data.services.find((s) => Number(s.repair_cost) > 0)!;
  const one = costSummary(ctx({ q: paid.ticket_no }));
  eq(one.count, 1, 'ค้นหาเลขที่งานแล้วค่าใช้จ่ายเหลือเคสเดียว');
  eq(Math.round(one.total), Math.round(Number(paid.repair_cost)), 'ยอดของเคสนั้นถูกต้อง');
}

// ───── ความพึงพอใจ + ติดตามแบบประเมิน
{
  const s = satisfaction(ctx());
  ok(s.n > 0, 'มีแบบประเมินในข้อมูลจำลอง');
  ok(s.avg != null && s.avg >= 0 && s.avg <= 100, 'คะแนนเฉลี่ยอยู่ในช่วง 0–100');
  eq(s.q.length, 5, 'คะแนนรายข้อครบ 5 ข้อ');
  ok(s.q.every((q) => q.pct >= 0 && q.pct <= 100), 'เปอร์เซ็นต์รายข้ออยู่ในช่วง 0–100');

  const tr = svTrack(ctx());
  ok(tr.pend.every((t) => t.status === 'DONE'), 'รายการรอประเมินมีแต่งานที่ปิดแล้ว');
  ok(tr.evaluated.every((t) => data.survey.has(t.ticket_no)), 'รายการประเมินแล้วมีแบบประเมินจริง');
}

// ───── สรุปรายเดือน
{
  const rows = monthRows(ctx());
  eq(rows.length, 12, 'สรุปรายเดือนมี 12 เดือน');
  ok(rows.every((m) => m.done + m.open + m.voided === m.total), 'แต่ละเดือน: เสร็จสิ้น + ค้าง + ยกเลิก = ทั้งหมด');
  eq(rows.filter((m) => m.sel).length, 0, 'โหมดทุกช่วงเวลา ไม่ไฮไลต์เดือนไหน');
  const one = monthRows(makeCtx(data, { ...defaultFilter(), mode: 'month', month: rows[11].key }));
  eq(one.filter((m) => m.sel).length, 1, 'เลือกเดือนเดียว ไฮไลต์เดือนเดียว');
  eq(one.find((m) => m.sel)!.key, rows[11].key, 'ไฮไลต์ตรงกับเดือนที่เลือก');
}

console.log(`\nDashboard analytics: ผ่าน ${pass} ข้อ · ไม่ผ่าน ${fails.length} ข้อ`);
if (fails.length) { fails.forEach((n) => console.log(' ✗ ' + n)); process.exit(1); }
console.log('ทั้งหมดผ่าน ✓');

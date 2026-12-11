// ── แก้ 2026-10-22: ล็อกเวอร์ชันไลบรารีทุกตัว (เดิมไม่ระบุเวอร์ชัน → อัปเดตเองแล้วฟังก์ชันพังตอนเริ่ม = 503)
//    และใช้ Deno.serve แทน std/http/server รุ่นเก่า · ส่วนอื่นเหมือนเดิมทุกบรรทัด
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { PNG } from "npm:pngjs@7.0.0";
import { Buffer } from "node:buffer";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // รองรับ:
    // { "ticket_no": "ICT-2609-1" }
    // หรือ Supabase Database Webhook
    const body = await req.json();

    const ticket_no =
      body.ticket_no ??
      body.record?.ticket_no ??
      body.new_record?.ticket_no;

    if (!ticket_no) {
      return new Response(
        JSON.stringify({
          error: "Missing ticket_no in request body",
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // ===============================================================
    // 1) ดึงข้อมูลจาก Supabase
    // ===============================================================
    const [t1, t2, t3, t4] = await Promise.all([
      supabase
        .from("ticket_services")
        .select("*")
        .eq("ticket_no", ticket_no)
        .single(),

      supabase
        .from("tickets")
        .select("*")
        .eq("ticket_no", ticket_no)
        .single(),

      supabase
        .from("ticket_survey")
        .select("*")
        .eq("ticket_no", ticket_no)
        .maybeSingle(),

      supabase
        .from("tickets_log")
        .select("*")
        .eq("ticket_no", ticket_no)
        .order("created_at", { ascending: true }),
    ]);

    if (t1.error) {
      console.warn("[PDF] ticket_services error:", t1.error.message);
    }

    if (t2.error) {
      console.warn("[PDF] tickets error:", t2.error.message);
    }

    if (t3.error) {
      console.warn("[PDF] ticket_survey error:", t3.error.message);
    }

    if (t4.error) {
      console.warn("[PDF] tickets_log error:", t4.error.message);
    }

    const service = t1.data ?? {};
    const ticket = t2.data ?? {};
    const survey = t3.data ?? {};

    if (!service.ticket_no && !ticket.ticket_no) {
      return new Response(
        JSON.stringify({
          error: "No data found for this ticket_no",
          ticket_no,
        }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // ===============================================================
    // 2) จัดการ Log การอนุมัติ
    // ===============================================================
    const logRows: any[] = Array.isArray(t4.data)
      ? t4.data
      : (t4.data ? [t4.data] : []);

    const byStep = (step: string) => {
      return logRows.find((row: any) => row.step_name === step) ?? {};
    };

    const mgrLog = byStep("MANAGER_APPROVE");
    // [แก้ไข] ตอน ICO กดส่งต่อ ระบบบันทึก step_name = "ICT_ACTION"
    // comment ขึ้นต้นด้วย "ICO" (เช่น "ICO บันทึกงานและส่งต่อ ITL")
    // เลือกรายการล่าสุด (กรณีถูกตีกลับแล้วส่งต่อใหม่) และยังรองรับ ICO_CHECK แบบเดิม
    // ต้องเป็นตอน "ส่งต่อ" เท่านั้น (ไม่นับ "ICO บันทึกร่าง")
    const icoForwardLog =
      [...logRows].reverse().find((row: any) => {
        const comment = String(row.comment ?? "").trim();
        return row.step_name === "ICT_ACTION" &&
          comment.startsWith("ICO") &&
          comment.includes("ส่งต่อ");
      }) ?? null;

    // ICO: ใช้เฉพาะ log ตอนส่งต่อ (ไม่ใช้ ICO_CHECK เพราะมี COMMENT/INTERNAL_NOTE/DIRECT_FORWARD_ITL ปน)
    const icoLog = icoForwardLog ?? {};

    // [แก้ไข] ITL / ITM: เลือกเฉพาะแถวที่ status = APPROVED ล่าสุด
    // (กันไปหยิบแถว COMMENT / BACK_TO_ICO / BACK_TO_ITL มาเป็นเวลาอนุมัติ)
    const lastApproved = (step: string) =>
      [...logRows].reverse().find((row: any) =>
        row.step_name === step && row.status === "APPROVED"
      ) ?? {};

    const itlLog = lastApproved("ITL_APPROVE");
    const itmLog = lastApproved("IT_MGR_APPROVE");

    // MGR
    const mgrName = ticket.mgr_name || null;
    const mgrSigUrl = ticket.mgr_signature_url || null;
    const mgrTime = ticket.mgr_approved_at ?? mgrLog.created_at ?? null;

    // ICO
    // [แก้ไข] ถ้า work_owner เป็น ITL → ไม่ถือว่า ICO รับงาน (ไม่ลงชื่อ/วันที่ ICO)
    const isItlOwner =
      String(service.work_owner ?? "").trim().toUpperCase() === "ITL";

    const icoTime = isItlOwner
      ? null
      : (ticket.ico_approved_at ?? ticket.ico_submitted_at ?? icoLog.created_at ?? null);

    // ITL
    const itlName = ticket.itl_name ?? itlLog.action_by ?? null;
    const itlTime = ticket.itl_approved_at ?? itlLog.created_at ?? null;

    // IT Manager
    const itmName = ticket.itm_name ?? itmLog.action_by ?? null;
    const itmTime = ticket.itm_approved_at ?? itmLog.created_at ?? null;

    const data = {
      ...service,
      ...ticket,
      ...survey,

      mgr_name: mgrName,
      mgr_signature_url: mgrSigUrl,
      mgr_approved_at: mgrTime,
      mgr_comment: ticket.mgr_comment ?? mgrLog.comment ?? null,

      ico_approved_at: icoTime,
      // ลายเซ็นเจ้าหน้าที่ (แนบจากหน้าจัดการงาน — migration 010) ไม่มีก็พิมพ์ชื่อแทน
      ico_signature_url: isItlOwner ? null : (ticket.ico_sig_url || null),

      itl_name: itlName,
      itl_approved_at: itlTime,
      itl_signature_url: ticket.itl_sig_url || null,

      itm_name: itmName,
      itm_approved_at: itmTime,
      itm_signature_url: ticket.itm_sig_url || null,

      // NOTE: ลายเซ็นผู้ประเมิน (survey) เก็บเป็น base64 data URI
      // ในคอลัมน์ signature_data ของตาราง ticket_survey
      survey_signature_url: survey.signature_data ?? null,
    };

    console.log(`[PDF Debug] ${ticket_no}`, {
      work_owner: service.work_owner,
      isItlOwner,
      mgr_name: data.mgr_name,
      mgr_signature_url: data.mgr_signature_url,
      mgr_approved_at: data.mgr_approved_at,
      ico_approved_at: data.ico_approved_at,
      itl_name: data.itl_name,
      itl_approved_at: data.itl_approved_at,
      itm_name: data.itm_name,
      itm_approved_at: data.itm_approved_at,
      survey_signature_url: data.survey_signature_url,
      has_survey: !!survey.created_at,
      log_steps: logRows.map((row: any) => ({
        step: row.step_name,
        by: row.action_by,
        at: row.created_at,
      })),
    });

    // ===============================================================
    // 3) โหลด Template และ Font
    // ===============================================================
    const [pdfRes, fontRes, fontBoldRes] = await Promise.all([
      fetch(
        "https://dcsjvursqnvhcwbeqzmd.supabase.co/storage/v1/object/public/ticket-files/templates/FM-IC-001%20Rev.9.pdf",
      ),
      fetch(
        "https://dcsjvursqnvhcwbeqzmd.supabase.co/storage/v1/object/public/ticket-files/fonts/2.3.2%20THSarabunNew.ttf",
      ),
      fetch(
        "https://dcsjvursqnvhcwbeqzmd.supabase.co/storage/v1/object/public/ticket-files/fonts/THSarabunNew%20Bold.ttf",
      ),
    ]);

    if (!pdfRes.ok || !fontRes.ok || !fontBoldRes.ok) {
      throw new Error("Cannot load PDF template or font files");
    }

    const pdfDoc = await PDFDocument.load(await pdfRes.arrayBuffer());

    pdfDoc.registerFontkit(fontkit);

    const fontNormal = await pdfDoc.embedFont(await fontRes.arrayBuffer());
    const fontBold = await pdfDoc.embedFont(await fontBoldRes.arrayBuffer());

    const page = pdfDoc.getPages()[0];

    // ===============================================================
    // 4) Function ช่วยจัดข้อความ
    // ===============================================================
    // ตัดบรรทัดตาม "คำ" (ไทย/อังกฤษ) ด้วย Intl.Segmenter — ไม่ตัดกลางคำ เช่น "Comp act" / "4 9 GB"
    // คำที่ยาวเกินความกว้างกล่องค่อยตัดตามตัวอักษร (ไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ)
    const wordSeg = new Intl.Segmenter("th", { granularity: "word" });
    const graphSeg = new Intl.Segmenter("th", { granularity: "grapheme" });
    // แยกคำ แล้วติดวงเล็บ/เครื่องหมายเข้ากับคำข้างเคียง — ไม่ให้ "(" ค้างท้ายบรรทัด หรือ ")" ขึ้นต้นบรรทัด
    const OPEN_P = /^[(\[{“"'‘]+$/;
    const wordTokens = (para: string): string[] => {
      const out: string[] = [];
      let pending = "";
      for (const sg of wordSeg.segment(para)) {
        const seg = sg.segment;
        if (/^\s+$/.test(seg)) { if (pending) { out.push(pending); pending = ""; } out.push(seg); continue; }
        if (OPEN_P.test(seg) || (pending && !sg.isWordLike)) { pending += seg; continue; }
        if (!sg.isWordLike && out.length && !/\s$/.test(out[out.length - 1]) && !pending) { out[out.length - 1] += seg; continue; }
        out.push(pending + seg); pending = "";
      }
      if (pending) out.push(pending);
      return out;
    };

    // ตัดบรรทัดแบบไหลต่อเนื่อง: บรรทัดที่ i กว้างได้ widthOf(i) — รองรับแถวที่สั้นกว่าเพราะมีหัวข้อพิมพ์อยู่ต้นแถว
    const flowLines = (text: string, font: any, size: number, widthOf: (i: number) => number): string[] => {
      const W = (t: string) => font.widthOfTextAtSize(t, size);
      const lines: string[] = [];
      let cur = "";
      const push = () => { lines.push(cur.trimEnd()); cur = ""; };
      String(text).replace(/\r/g, "").split("\n").forEach((para, pi) => {
        if (pi > 0) push();
        for (const segment of wordTokens(para)) {
          if (W(cur + segment) <= widthOf(lines.length)) { cur += segment; continue; }
          if (cur.trim() !== "") push();
          const word = segment.replace(/^\s+/, "");
          if (W(word) <= widthOf(lines.length)) { cur = word; continue; }
          // คำเดียวยาวเกินบรรทัด → ตัดทีละตัวอักษร (ไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ)
          for (const { segment: g } of graphSeg.segment(word)) {
            if (W(cur + g) > widthOf(lines.length) && cur !== "") push();
            cur += g;
          }
        }
      });
      if (cur.trim() !== "") push();
      while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      return lines.length ? lines : [""];
    };
    const wrapTextTH = (text: string, font: any, size: number, maxWidth: number): string[] =>
      flowLines(text, font, size, () => maxWidth);

    // ข้อความที่ยาวเกินกล่องในใบงาน → พิมพ์ฉบับเต็มต่อในหน้า "รายละเอียดเพิ่มเติม" (ไม่ตัดทิ้ง)
    const overflow: { label: string; text: string }[] = [];

    const BANGKOK_TZ = "Asia/Bangkok";

    const getDateParts = (date: Date) => {
      const parts = new Intl.DateTimeFormat(
        "th-TH-u-ca-buddhist-nu-latn",
        {
          timeZone: BANGKOK_TZ,
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        },
      ).formatToParts(date);

      const get = (type: string) => {
        return parts.find((part) => part.type === type)?.value ?? "";
      };

      return {
        day: get("day"),
        month: get("month"),
        year: get("year"),
        hour: get("hour"),
        minute: get("minute"),
      };
    };

    const formatDate = (value: any): string => {
      if (!value) return "";

      const date = new Date(value);

      if (Number.isNaN(date.getTime())) {
        return String(value);
      }

      const { day, month, year } = getDateParts(date);

      return `${day}/${month}/${year}`;
    };

    // ตัวอย่าง: 07/09/69 09:59
    const formatShortDT = (value: any): string => {
      if (!value) return "";

      const date = new Date(value);

      if (Number.isNaN(date.getTime())) {
        console.warn("[PDF Date Invalid]", value);
        return "";
      }

      const { day, month, year, hour, minute } = getDateParts(date);
      const shortYear = String(year).slice(-2);

      return `${day}/${month}/${shortYear} ${hour}:${minute}`;
    };

    const drawInBox = (
      text: any,
      box: { x: number; y: number; width: number; height: number },
      opts: {
        maxSize?: number;
        minSize?: number;
        lineHeightRatio?: number;
        isBold?: boolean;
        align?: "left" | "center" | "right";
        valign?: "top" | "center";
        padding?: number;
        /** ชื่อช่อง — ถ้าใส่ ข้อความที่ไม่พอกล่องจะไปพิมพ์ฉบับเต็มในหน้าถัดไป */
        label?: string;
      } = {},
    ) => {
      if (text === null || text === undefined || text === "") {
        return;
      }

      const {
        maxSize = 14,
        minSize = 8,
        lineHeightRatio = 1.25,
        isBold = false,
        align = "center",
        valign = "center",
        padding = 3,
        label,
      } = opts;

      const font = isBold ? fontBold : fontNormal;
      const usableWidth = Math.max(10, box.width - (padding * 2));
      const usableHeight = Math.max(
        box.height - (padding * 2),
        box.height * 0.6,
      );

      let size = maxSize;
      let lines: string[] = [];
      let lineHeight = size * lineHeightRatio;

      while (size >= minSize) {
        lines = wrapTextTH(String(text), font, size, usableWidth);
        lineHeight = size * lineHeightRatio;

        const totalHeight = lines.length * lineHeight;

        if (totalHeight <= usableHeight || lines.length <= 1) {
          break;
        }

        size -= 0.5;
      }

      const maxLines = Math.max(
        1,
        Math.floor(usableHeight / lineHeight),
      );

      if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        if (label) {
          overflow.push({ label, text: String(text) });
          lines[maxLines - 1] = "(ฉบับเต็มดูหน้าถัดไป)";
        } else {
          const last = lines[maxLines - 1] ?? "";
          lines[maxLines - 1] = last.slice(0, Math.max(0, last.length - 1)) + "…";
        }
      }

      const blockHeight = lines.length * lineHeight;

      let baselineY: number;

      if (valign === "top") {
        baselineY = box.y + box.height - padding - (lineHeight * 0.82);
      } else {
        baselineY =
          box.y +
          (box.height / 2) +
          (blockHeight / 2) -
          (lineHeight * 0.82);
      }

      lines.forEach((line, index) => {
        let x = box.x + padding;

        if (align === "center") {
          const lineWidth = font.widthOfTextAtSize(line, size);
          x = box.x + ((box.width - lineWidth) / 2);
        }

        if (align === "right") {
          const lineWidth = font.widthOfTextAtSize(line, size);
          x = box.x + box.width - lineWidth - padding;
        }

        page.drawText(line, {
          x,
          y: baselineY - (index * lineHeight),
          size,
          font,
          color: rgb(0, 0, 0),
        });
      });
    };

    // ===============================================================
    // 4.1) ช่องข้อความยาวที่มีเส้นบรรทัดในแบบฟอร์ม → วางตัวหนังสือบนเส้นพอดี
    //   ระยะเส้นในแบบฟอร์ม FM-IC-001 Rev.9 = 21.7 pt (วัดจากไฟล์ต้นฉบับ)
    //   1) ปกติ: บรรทัดละแถว ตัวใหญ่สุดที่พอ 14 → 11 pt
    //   2) ข้อความยาว: ตัว 10 pt · แถวล่าง ๆ 2 บรรทัด แถวบน 1 บรรทัด (เต็มถึงแถวล่างสุด ไม่ทับเส้น)
    //   3) ยังไม่พอ: แบบ 1) แล้วพิมพ์ฉบับเต็มในหน้า "รายละเอียดเพิ่มเติม" — ไม่ย่อจนอ่านไม่ออก ไม่ตัดทิ้ง
    // ===============================================================
    type Row = { x0: number; x1: number; bottom: number };
    const ROW_H = 21.7;
    // single = แถวที่ห้ามวาง 2 บรรทัด (แถวที่มีหัวข้อ/เลขข้อพิมพ์อยู่ต้นแถว) — บรรทัดเกินไปใช้แถวอื่นแทน
    const drawInRows = (text: any, rows: Row[], label: string, single: number[] = [0]) => {
      if (text === null || text === undefined || String(text).trim() === "") return;
      const t = String(text).trim();
      const R = rows.length;
      type Slot = { x: number; y: number; w: number };
      const put = (slots: Slot[], lines: string[], size: number) =>
        lines.forEach((ln, i) => page.drawText(ln, { x: slots[i].x, y: slots[i].y, size, font: fontBold, color: rgb(0, 0, 0) }));
      const fit = (slots: Slot[], size: number) => flowLines(t, fontBold, size, (i) => slots[Math.min(i, slots.length - 1)].w);
      const one: Slot[] = rows.map((r) => ({ x: r.x0, y: r.bottom + 5.5, w: r.x1 - r.x0 }));
      // 1) บรรทัดละแถว — ตัวใหญ่สุดที่พอ (14 → 11 pt)
      for (let size = 14; size >= 11; size -= 0.5) {
        const lines = fit(one, size);
        if (lines.length <= R) return put(one, lines, size);
      }
      // 2) ตัว 10 pt: แถวล่าง ๆ วาง 2 บรรทัด แถวบน 1 บรรทัด → เต็มลงถึงแถวล่างสุด ทุกบรรทัดอยู่ในกรอบแถว
      const canDouble = rows.map((_, k) => !single.includes(k));
      const maxLines = R + canDouble.filter(Boolean).length;
      const slotsFor = (n: number): Slot[] => {
        // จำนวนแถวที่ต้องวาง 2 บรรทัด — เลือกจากแถวล่างขึ้นบน (แถวล่างสุดไม่เหลือคำเดียวโหว่ ๆ) ข้ามแถวที่ห้าม
        let dbl = Math.max(0, n - R);
        const isDbl = rows.map(() => false);
        for (let k = R - 1; k >= 0 && dbl > 0; k--) if (canDouble[k]) { isDbl[k] = true; dbl--; }
        return rows.flatMap((r, k) => isDbl[k]
          ? [{ x: r.x0, y: r.bottom + 14.0, w: r.x1 - r.x0 }, { x: r.x0, y: r.bottom + 3.8, w: r.x1 - r.x0 }]
          : [{ x: r.x0, y: r.bottom + 7.2, w: r.x1 - r.x0 }]);
      };
      let n = R + 1;
      for (let k = 0; k < 3; k++) {
        const len = fit(slotsFor(n), 10).length;
        if (len === n || len > maxLines) { n = len; break; }
        n = len;
      }
      if (n <= maxLines) {
        const slots = slotsFor(n);
        const lines = fit(slots, 10);
        if (lines.length <= slots.length) return put(slots, lines, 10);
      }
      // 3) ยาวเกินช่อง → ตัว 14 pt เต็มช่อง + พิมพ์ฉบับเต็มในหน้าถัดไป
      const lines = fit(one, 14).slice(0, R);
      lines[R - 1] = "(ฉบับเต็มดูหน้าถัดไป)";
      put(one, lines, 14);
      overflow.push({ label, text: t });
    };

    // ช่องปัญหาของผู้แจ้งมีเลข 1. 2. 3. พิมพ์ไว้ทุก 2 แถว → ถ้าผู้แจ้งพิมพ์มาเป็นข้อ ๆ (2–3 ข้อ)
    // วางข้อที่ k ตรงแถวเลข k (ใช้ได้ 2 แถว) และตัดเลขที่ผู้แจ้งพิมพ์ซ้ำออก · ไม่เข้าเงื่อนไข → ไหลต่อเนื่องตามปกติ
    const drawNumbered = (text: any, rows: Row[], label: string) => {
      const raw = String(text ?? "").replace(/\r/g, "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const NUM = /^\(?\d{1,2}\s*[.)]\s*/;
      const paras = raw.map((x) => x.replace(NUM, ""));
      // เฉพาะเมื่อผู้แจ้งพิมพ์เป็นข้อจริง ๆ (ทุกบรรทัดขึ้นต้นด้วยเลข) — ย่อหน้าธรรมดาไม่จับลงช่องเลขข้อ
      if (paras.length >= 2 && paras.length <= 3 && raw.every((x) => NUM.test(x))) {
        for (const [size, perRow] of [[14, 1], [10, 2]] as const) {
          const placed: { t: string; x: number; y: number }[] = [];
          const ok = paras.every((para, k) => {
            const rr = rows.slice(k * 2, k * 2 + 2);
            // แถวที่มีเลขข้อ (แถวแรกของข้อ) วางบรรทัดเดียวเสมอ · แถวถัดไปวาง 2 บรรทัดได้
            const slots = rr.flatMap((r, j) => perRow === 1 || j === 0
              ? [{ x: r.x0, y: r.bottom + (perRow === 1 ? 5.5 : 7.2), w: r.x1 - r.x0 }]
              : [{ x: r.x0, y: r.bottom + 14.0, w: r.x1 - r.x0 }, { x: r.x0, y: r.bottom + 3.8, w: r.x1 - r.x0 }]);
            const lines = flowLines(para, fontBold, size, (i) => slots[Math.min(i, slots.length - 1)].w);
            if (lines.length > slots.length) return false;
            lines.forEach((t, i) => placed.push({ t, x: slots[i].x, y: slots[i].y }));
            return true;
          });
          if (ok) {
            placed.forEach((p) => page.drawText(p.t, { x: p.x, y: p.y, size, font: fontBold, color: rgb(0, 0, 0) }));
            return;
          }
        }
      }
      drawInRows(text, rows, label, [0, 2, 4]);
    };

    // ===============================================================
    // 5) วาดวันเวลาใต้ลายเซ็น
    // ===============================================================
    const drawSignatureDate = (
      value: any,
      box: { x: number; y: number; width: number; height: number },
    ) => {
      const text = formatShortDT(value);

      if (!text) {
        console.log("[PDF Date Empty]", { value, box });
        return;
      }

      // ขนาดตัวอักษรวันที่/เวลา เท่ากันทุกช่องลายเซ็น (10pt)
      const size = 10;

      const textWidth = fontBold.widthOfTextAtSize(text, size);

      // ยกขึ้นจากขอบล่าง 2.5pt
      const x = box.x + ((box.width - textWidth) / 2);
      const y = box.y + 2.5;

      page.drawText(text, {
        x,
        y,
        size,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      console.log("[PDF Date Drawn]", {
        text,
        x,
        y,
        box,
      });
    };

    // ===============================================================
    // 6) วาดลายเซ็นรูป
    // ===============================================================

    // ครอบตัดขอบว่าง/โปร่งใสรอบลายเซ็นออก เพื่อให้เวลาย่อ/ขยายเข้ากล่อง
    // ลายเซ็นเต็มพื้นที่จริงๆ ไม่ใช่มีขอบขาวเหลือเยอะจนดูตัวเล็ก
    const trimSignaturePadding = (buffer: Uint8Array): Uint8Array => {
      try {
        const png = PNG.sync.read(Buffer.from(buffer));
        const { width, height, data } = png;

        // ลายเซ็นจากรูปถ่าย/สแกน (พื้นทึบเกินครึ่งภาพ) → ทำพื้นกระดาษให้โปร่งใส
        // ใช้ความสว่างของกระดาษจริง (percentile 75) จึงรองรับกระดาษเทา/ฟ้า/เหลือง
        // ลายเซ็นที่วาดจาก signature pad พื้นใสอยู่แล้ว → ไม่เข้าเงื่อนไขนี้
        {
          const total = width * height;
          let opaque = 0;
          const hist = new Uint32Array(256);
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] > 200) {
              opaque++;
              hist[(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) | 0]++;
            }
          }
          if (opaque > total * 0.5) {
            let acc = 0;
            let bg = 255;
            for (let v = 0; v < 256; v++) {
              acc += hist[v];
              if (acc >= opaque * 0.75) { bg = v; break; }
            }
            const solid = bg * 0.55;
            const clear = bg * 0.82;
            for (let i = 0; i < data.length; i += 4) {
              const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
              if (l >= clear) { data[i + 3] = 0; continue; }
              const k = l <= solid ? 1 : (clear - l) / (clear - solid);
              data[i] = 20; data[i + 1] = 40; data[i + 2] = 74;
              data[i + 3] = Math.round(data[i + 3] * k);
            }
          }
        }

        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const idx = (width * y + x) << 2;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];

            // ถือว่าเป็น "เนื้อ" ลายเซ็น ถ้าไม่โปร่งใส และไม่ใช่สีขาวล้วน
            const isOpaque = a > 10;
            const isNotWhite = !(r > 250 && g > 250 && b > 250);

            if (isOpaque && isNotWhite) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (maxX < minX || maxY < minY) {
          // ไม่พบเนื้อหาลายเซ็น (รูปว่างเปล่า) ใช้รูปเดิม
          return buffer;
        }

        const padding = 4;

        minX = Math.max(0, minX - padding);
        minY = Math.max(0, minY - padding);
        maxX = Math.min(width - 1, maxX + padding);
        maxY = Math.min(height - 1, maxY + padding);

        const cropWidth = maxX - minX + 1;
        const cropHeight = maxY - minY + 1;

        const cropped = new PNG({ width: cropWidth, height: cropHeight });

        for (let y = 0; y < cropHeight; y++) {
          for (let x = 0; x < cropWidth; x++) {
            const srcIdx = (width * (y + minY) + (x + minX)) << 2;
            const dstIdx = (cropWidth * y + x) << 2;

            cropped.data[dstIdx] = data[srcIdx];
            cropped.data[dstIdx + 1] = data[srcIdx + 1];
            cropped.data[dstIdx + 2] = data[srcIdx + 2];
            cropped.data[dstIdx + 3] = data[srcIdx + 3];
          }
        }

        return PNG.sync.write(cropped);
      } catch (error) {
        console.warn(
          "[PDF Signature] Trim failed, using original image",
          error,
        );
        return buffer;
      }
    };

    const embedSig = async (
      urlOrData: string | null | undefined,
      box: { x: number; y: number; width: number; height: number },
    ) => {
      if (!urlOrData) return;

      try {
        let buffer: ArrayBuffer;
        let contentType = "";

        if (urlOrData.startsWith("data:")) {
          // base64 data URI เช่น "data:image/png;base64,...."
          const match = urlOrData.match(/^data:(.+?);base64,(.*)$/s);

          if (!match) {
            console.warn("[PDF Signature] Invalid data URI");
            return;
          }

          contentType = match[1];

          const binary = atob(match[2]);
          const bytes = new Uint8Array(binary.length);

          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }

          buffer = bytes.buffer;
        } else {
          const response = await fetch(urlOrData);

          if (!response.ok) {
            console.warn("[PDF Signature Fetch Failed]", urlOrData);
            return;
          }

          buffer = await response.arrayBuffer();
          contentType = response.headers.get("content-type") ?? "";
        }

        // ครอบตัดขอบว่างออกก่อน (รองรับเฉพาะ PNG ที่มักมาจาก signature pad)
        if (contentType.includes("png")) {
          buffer = trimSignaturePadding(new Uint8Array(buffer)).buffer as ArrayBuffer;
        }

        const image = contentType.includes("png")
          ? await pdfDoc.embedPng(buffer)
          : await pdfDoc.embedJpg(buffer);

        const scale = Math.min(
          box.width / image.width,
          box.height / image.height,
        );

        const width = image.width * scale;
        const height = image.height * scale;

        const x = box.x + ((box.width - width) / 2);
        const y = box.y + ((box.height - height) / 2);

        page.drawImage(image, {
          x,
          y,
          width,
          height,
        });
      } catch (error) {
        console.warn("[PDF embedSig failed]", error);
      }
    };

    const drawCheck = (
      checked: any,
      box: { x: number; y: number; width: number; height: number },
    ) => {
      if (
        !checked &&
        checked !== true &&
        checked !== 1 &&
        checked !== "true"
      ) {
        return;
      }

      const cx = box.x + (box.width / 2);
      const cy = box.y + (box.height / 2);
      const size = Math.min(box.width, box.height) * 0.55;

      page.drawLine({
        start: {
          x: cx - (size * 0.45),
          y: cy - (size * 0.05),
        },
        end: {
          x: cx - (size * 0.05),
          y: cy - (size * 0.38),
        },
        thickness: 1.5,
        color: rgb(0, 0, 0),
      });

      page.drawLine({
        start: {
          x: cx - (size * 0.05),
          y: cy - (size * 0.38),
        },
        end: {
          x: cx + (size * 0.48),
          y: cy + (size * 0.42),
        },
        thickness: 1.5,
        color: rgb(0, 0, 0),
      });
    };

    // ===============================================================
    // 7) วาดข้อมูลทั่วไป
    // ===============================================================
    drawInBox(
      formatDate(data.request_date),
      { x: 50, y: 708, width: 108, height: 12 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      formatDate(data.required_date),
      { x: 220, y: 707, width: 81, height: 14 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      data.requester_name,
      { x: 48, y: 685, width: 111, height: 14 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      data.department,
      { x: 196, y: 685, width: 103, height: 14 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      data.location,
      { x: 79, y: 664, width: 80, height: 18 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      data.asset_id,
      { x: 201, y: 664, width: 99, height: 14 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      data.ticket_no,
      { x: 486, y: 815, width: 92, height: 22 },
      { isBold: true, align: "right" },
    );

    drawInBox(
      data.staff_name,
      { x: 350, y: 707, width: 80, height: 14 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      formatDate(data.received_date),
      { x: 477, y: 707, width: 96, height: 13 },
      { isBold: true, align: "center" },
    );

    drawInBox(
      formatDate(data.finish_date),
      { x: 404, y: 361, width: 111, height: 16 },
      { isBold: true, align: "center" },
    );

    drawNumbered(
      data.issue_detail,
      [613.0, 591.3, 569.5, 547.8, 526.1, 504.4, 482.7].map((b) => ({ x0: 35, x1: 298, bottom: b })),
      "ปัญหาการใช้งาน / ความต้องการ",
    );

    drawInRows(
      data.inspection_detail,
      [{ x0: 371, x1: 572, bottom: 678.2 }, ...[656.4, 634.7, 613.0].map((b) => ({ x0: 307, x1: 572, bottom: b }))],
      "ตรวจสอบแล้วพบว่า",
    );

    drawInRows(
      data.action_detail,
      [569.5, 547.8, 526.1, 504.4].map((b) => ({ x0: 307, x1: 427, bottom: b })),
      "การให้บริการ หรือการแก้ไขปัญหา",
      [],
    );

    drawInRows(
      data.recommendations,
      [{ x0: 350, x1: 572, bottom: 273.4 }, ...[251.7, 230.0, 208.3].map((b) => ({ x0: 307, x1: 572, bottom: b }))],
      "ข้อเสนอแนะ",
    );

    // D = บันทึกการแก้ปัญหาเพิ่มเติม: หมายเหตุ/การแก้ไขเพิ่มเติม (additional_notes)
    drawInRows(
      data.additional_notes,
      [{ x0: 398, x1: 572, bottom: 338.6 }, ...[316.9, 295.2].map((b) => ({ x0: 307, x1: 572, bottom: b }))],
      "บันทึกการแก้ปัญหาเพิ่มเติม",
    );

    drawInBox(
      data.repair_cost,
      { x: 372, y: 483, width: 57, height: 20 },
      { isBold: true, align: "center" },
    );

    // ===============================================================
    // 8) ลายเซ็น + วันเวลา
    // ===============================================================
    const DT_H = 12;

    // ผู้แจ้ง
    const requesterSigBox = {
      x: 22,
      y: 448 + DT_H,
      width: 134,
      height: 33 - DT_H,
    };

    const requesterDtBox = {
      x: 22,
      y: 448,
      width: 134,
      height: DT_H,
    };

    drawInBox(
      data.requester_name,
      requesterSigBox,
      { isBold: true, align: "center" },
    );

    // [แก้ไข] ใช้ created_at ของ ticket ตรง ๆ
    // เพราะ data.created_at ถูก survey ทับหลังมีการประเมิน
    drawSignatureDate(ticket.created_at ?? service.created_at, requesterDtBox);

    // MGR
    const mgrSigBox = {
      x: 163,
      y: 448 + DT_H,
      width: 136,
      height: 31 - DT_H,
    };

    const mgrDtBox = {
      x: 163,
      y: 448,
      width: 136,
      height: DT_H,
    };

    if (data.mgr_signature_url) {
      await embedSig(data.mgr_signature_url, mgrSigBox);
    } else {
      drawInBox(
        data.mgr_name,
        mgrSigBox,
        { isBold: true, align: "center" },
      );
    }

    drawSignatureDate(data.mgr_approved_at, mgrDtBox);

    // ICO
    const icoSigBox = {
      x: 304,
      y: 448 + DT_H,
      width: 60,
      height: 33 - DT_H,
    };

    const icoDtBox = {
      x: 304,
      y: 448,
      width: 60,
      height: DT_H,
    };

    // ลงชื่อ + เวลา ICO พร้อมกัน ตอน ICO กด "ส่งต่อ"
    // (ico_approved_at หรือ log ICO_CHECK ถูกบันทึกตอนส่งต่อ)
    // ถ้า work_owner = ITL → icoTime เป็น null ตั้งแต่ส่วน 2 → ช่องว่าง
    // ยังไม่ส่งต่อ (แค่บันทึก) → ไม่มีเวลา → ช่องว่าง
    if (data.ico_approved_at) {
      if (data.ico_signature_url) {
        await embedSig(data.ico_signature_url, icoSigBox);
      } else {
        drawInBox(
          data.staff_name,
          icoSigBox,
          { isBold: true, align: "center", maxSize: 11 },
        );
      }

      drawSignatureDate(data.ico_approved_at, icoDtBox);
    }

    // ITL
    const itlSigBox = {
      x: 367,
      y: 448 + DT_H,
      width: 62,
      height: 32 - DT_H,
    };

    const itlDtBox = {
      x: 367,
      y: 448,
      width: 62,
      height: DT_H,
    };

    // ลายเซ็น ITL วางเมื่ออนุมัติแล้วเท่านั้น (ตีกลับ = ไม่มีเวลาอนุมัติ → ใช้ชื่อตามเดิม)
    if (data.itl_signature_url && data.itl_approved_at) {
      await embedSig(data.itl_signature_url, itlSigBox);
    } else {
      drawInBox(
        data.itl_name,
        itlSigBox,
        { isBold: true, align: "center", maxSize: 11 },
      );
    }

    drawSignatureDate(data.itl_approved_at, itlDtBox);

    // ITM
    const itmSigBox = {
      x: 431,
      y: 447 + DT_H,
      width: 143,
      height: 32 - DT_H,
    };

    const itmDtBox = {
      x: 431,
      y: 447,
      width: 143,
      height: DT_H,
    };

    if (data.itm_signature_url && data.itm_approved_at) {
      await embedSig(data.itm_signature_url, itmSigBox);
    } else {
      drawInBox(
        data.itm_name,
        itmSigBox,
        { isBold: true, align: "center" },
      );
    }

    // หากยังไม่ IT Manager อนุมัติ จะว่างตามปกติ
    drawSignatureDate(data.itm_approved_at, itmDtBox);

    // ===============================================================
    // 9) Survey (ผู้ประเมิน)
    // ===============================================================
    // [แก้ไข] วาดลายเซ็น/ชื่อ/วันที่ เฉพาะเมื่อมีการประเมินจริง
    const hasSurvey = !!survey.created_at;

    const svSigBox = {
      x: 79,
      y: 137 + DT_H,
      width: 79,
      height: 26 - DT_H,
    };

    const svDtBox = {
      x: 79,
      y: 137,
      width: 79,
      height: DT_H,
    };

    if (hasSurvey) {
      // ถ้ามีรูปลายเซ็นผู้ประเมิน ให้ฝังรูป, ถ้าไม่มีค่อย fallback เป็นชื่อ
      if (data.survey_signature_url) {
        await embedSig(data.survey_signature_url, svSigBox);
      } else {
        drawInBox(
          data.submitted_by,
          svSigBox,
          { isBold: true, align: "center" },
        );
      }

      // ใช้ survey.created_at ตรง ๆ (ไม่ fallback ไป updated_at)
      drawSignatureDate(survey.created_at, svDtBox);
    }

    drawInBox(data.score_q1, { x: 224, y: 251, width: 78, height: 20 }, {
      isBold: true,
      align: "center",
    });

    drawInBox(data.score_q2, { x: 224, y: 230, width: 78, height: 20 }, {
      isBold: true,
      align: "center",
    });

    drawInBox(data.score_q3, { x: 224, y: 208, width: 76, height: 20 }, {
      isBold: true,
      align: "center",
    });

    drawInBox(data.score_q4, { x: 225, y: 187, width: 75, height: 19 }, {
      isBold: true,
      align: "center",
    });

    drawInBox(data.score_q5, { x: 223, y: 165, width: 79, height: 20 }, {
      isBold: true,
      align: "center",
    });

    drawInBox(data.score_total, { x: 224, y: 137, width: 79, height: 26 }, {
      isBold: true,
      align: "center",
    });

    // ===============================================================
    // 10) Checkbox
    // >>> ตำแหน่งนี้ผู้ใช้แจ้งว่ายังไม่ตรงจุดในเทมเพลตจริง
    // >>> รอพิกัด x, y ที่ถูกต้อง แล้วแก้ตรงนี้ (หน่วย point, จุดกำเนิดอยู่มุมล่างซ้ายของหน้า)
    // ===============================================================
    drawCheck(
      data.chk_resolved,
      { x: 40, y: 352, width: 25, height: 18 },
    );

    drawCheck(
      data.chk_explained,
      { x: 41, y: 309, width: 24, height: 16 },
    );

    // ===============================================================
    // 11) สร้างไฟล์ PDF และเขียนทับที่ path เดิมทุกครั้ง (ชื่อไฟล์คงที่
    //     ตาม ticket_no) เพื่อไม่ให้มีไฟล์ report สะสมใน storage
    //     ⚠️ เพราะ URL จะเหมือนเดิมทุกครั้ง ฝั่งที่ fetch URL นี้ไปใช้
    //     ควรกัน cache เอง (เช่น ?v=timestamp หรือ cache: 'no-store')
    // ===============================================================
    if (overflow.length) {
      const A4W = 595.28, A4H = 841.89, M = 48, SZ = 14, LH = SZ * 1.35;
      let p2 = pdfDoc.addPage([A4W, A4H]);
      let y = A4H - M;
      const line = (t: string, font: any, size: number) => {
        if (y < M) { p2 = pdfDoc.addPage([A4W, A4H]); y = A4H - M; }
        p2.drawText(t, { x: M, y, size, font, color: rgb(0, 0, 0) });
        y -= size * 1.35;
      };
      line(`รายละเอียดเพิ่มเติม (ต่อจากใบงาน) · ${ticket_no}`, fontBold, 18);
      y -= 6;
      for (const o of overflow) {
        line(o.label, fontBold, 15);
        for (const l of wrapTextTH(o.text, fontNormal, SZ, A4W - M * 2)) line(l, fontNormal, SZ);
        y -= LH / 2;
      }
    }

    const pdfBytes = await pdfDoc.save();

    // ชื่อไฟล์คงที่ตาม ticket_no เช่น tickets/ICT-2609-1.pdf
    const filePath = `tickets/${ticket_no}.pdf`;

    const { error: uploadError } = await supabase.storage
      .from("ticket-files")
      .upload(filePath, pdfBytes, {
        upsert: true, // เขียนทับไฟล์เดิมที่ path เดียวกัน แทนการสร้างไฟล์ใหม่
        contentType: "application/pdf",
        cacheControl: "0",
      });

    if (uploadError) {
      throw new Error(`Upload PDF failed: ${uploadError.message}`);
    }

    const { data: publicUrlData } = supabase.storage
      .from("ticket-files")
      .getPublicUrl(filePath);

    // ===============================================================
    // 12) อัปเดต attachment_urls
    // URL คงที่แล้ว (ไม่มี timestamp) จึงแค่กันไม่ให้ใส่ซ้ำ ถ้ามีอยู่แล้ว
    // ไม่ต้องแก้อะไร (เนื้อหาไฟล์เปลี่ยนแต่ URL เดิม อ่านได้ค่าล่าสุดอยู่แล้ว)
    // ===============================================================
    const { data: freshTicket } = await supabase
      .from("ticket_services")
      .select("attachment_urls")
      .eq("ticket_no", ticket_no)
      .single();

    const existingAttachments: any[] = Array.isArray(
      freshTicket?.attachment_urls,
    )
      ? freshTicket.attachment_urls
      : [];

    const alreadyThere = existingAttachments.some((item) => {
      const url = typeof item === "string" ? item : item?.url;
      return url === publicUrlData.publicUrl;
    });

    if (!alreadyThere) {
      const updatedAttachments = [
        ...existingAttachments,
        publicUrlData.publicUrl,
      ];

      const { error: updateError } = await supabase
        .from("ticket_services")
        .update({
          attachment_urls: updatedAttachments,
        })
        .eq("ticket_no", ticket_no);

      if (updateError) {
        console.warn(
          "[PDF] Cannot update attachment_urls:",
          updateError.message,
        );
      }
    }

    return new Response(
      JSON.stringify({
        message: "PDF Generated Successfully!",
        ticket_no,
        path: filePath,
        url: publicUrlData.publicUrl,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error("[PDF Generate Error]", error);

    return new Response(
      JSON.stringify({
        error: "PDF generation failed",
        detail: error instanceof Error ? error.message : String(error),
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
});

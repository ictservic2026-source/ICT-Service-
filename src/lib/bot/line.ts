/**
 * ตัวช่วยสร้างข้อความ LINE (text / Flex / quick reply) สำหรับแชตบอต ICT
 * โทนสีเดียวกับการ์ดแจ้งงานใน n8n (น้ำเงินทางการ)
 */
export type LineMessage = Record<string, unknown>;
export interface QuickItem { label: string; text?: string; data?: string; display?: string }

const NAVY = '#1E3A5F', BRAND = '#2B6CB0', SUB = '#7D8EA3', INK = '#1B2A3D';

export const clip = (v: unknown, n = 240) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? (s.length > n ? s.slice(0, n - 1) + '…' : s) : '-';
};

/** ปุ่มลัดใต้ข้อความ (สูงสุด 13 ปุ่ม, label ≤ 20 ตัวอักษร) */
export function quick(items: QuickItem[]) {
  return {
    items: items.slice(0, 13).map((q) => ({
      type: 'action',
      action: q.data
        ? { type: 'postback', label: q.label.slice(0, 20), data: q.data, displayText: (q.display ?? q.label).slice(0, 300) }
        : { type: 'message', label: q.label.slice(0, 20), text: (q.text ?? q.label).slice(0, 300) },
    })),
  };
}

export function text(t: string, q?: QuickItem[]): LineMessage {
  const m: LineMessage = { type: 'text', text: t.slice(0, 4900) };
  if (q?.length) m.quickReply = quick(q);
  return m;
}

export function row(label: string, value: unknown, opt: { color?: string; bold?: boolean; max?: number } = {}) {
  return {
    type: 'box', layout: 'baseline', spacing: 'sm',
    contents: [
      { type: 'text', text: label, size: 'sm', color: SUB, flex: 3 },
      { type: 'text', text: clip(value, opt.max), size: 'sm', color: opt.color || INK, weight: opt.bold ? 'bold' : 'regular', flex: 7, wrap: true },
    ],
  };
}

export type Btn =
  | { label: string; uri: string; style?: 'primary' | 'secondary' | 'link'; color?: string }
  | { label: string; data: string; display?: string; style?: 'primary' | 'secondary' | 'link'; color?: string };

export function button(b: Btn) {
  const action = 'uri' in b
    ? { type: 'uri', label: b.label.slice(0, 40), uri: b.uri }
    : { type: 'postback', label: b.label.slice(0, 40), data: b.data, displayText: (b.display ?? b.label).slice(0, 300) };
  return { type: 'button', style: b.style ?? 'primary', color: b.style === 'link' ? undefined : (b.color ?? BRAND), height: 'sm', action };
}

/** การ์ดมาตรฐาน: หัวน้ำเงิน + แท็กสี + แถวข้อมูล + ปุ่ม */
export function card(o: {
  title: string; subtitle?: string; tag?: string; tagColor?: string; rows: unknown[]; buttons?: Btn[]; alt: string; q?: QuickItem[];
}): LineMessage {
  const head: unknown[] = [{
    type: 'box', layout: 'horizontal', contents: [
      { type: 'text', text: 'ICT Service Desk', size: 'xs', color: '#A9C0DA', flex: 1, gravity: 'center' },
      ...(o.tag ? [{
        type: 'box', layout: 'vertical', backgroundColor: o.tagColor ?? BRAND, cornerRadius: '10px',
        paddingStart: '8px', paddingEnd: '8px', paddingTop: '2px', paddingBottom: '2px', flex: 0,
        contents: [{ type: 'text', text: o.tag, size: 'xxs', color: '#FFFFFF', weight: 'bold' }],
      }] : []),
    ],
  }, { type: 'text', text: o.title, size: 'md', color: '#FFFFFF', weight: 'bold', wrap: true, margin: 'sm' }];
  if (o.subtitle) head.push({ type: 'text', text: o.subtitle, size: 'lg', color: '#DCE8F6', weight: 'bold' });
  const bubble: Record<string, unknown> = {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: NAVY, paddingAll: '16px', spacing: 'xs', contents: head },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', contents: o.rows.length ? o.rows : [row('', '-')] },
  };
  if (o.buttons?.length) bubble.footer = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: o.buttons.map(button) };
  const m: LineMessage = { type: 'flex', altText: o.alt.slice(0, 400), contents: bubble };
  if (o.q?.length) m.quickReply = quick(o.q);
  return m;
}

/** postback data แบบ query string สั้น (LINE จำกัด 300 ตัวอักษร) */
export const pb = (p: Record<string, string>) => new URLSearchParams(p).toString();

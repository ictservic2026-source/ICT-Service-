/**
 * เรียก Gemini จากฝั่งเซิร์ฟเวอร์ (Vercel) — ใช้ 2 อย่าง:
 *  1) json(): แปลคำถามเป็นคำสั่ง (ตาม schema)
 *  2) write(): อ่านข้อมูลจริงที่ระบบดึงมา แล้วอธิบาย/สรุปเป็นภาษาไทย
 * ตั้งค่า Vercel: GEMINI_API_KEY (จำเป็น) · GEMINI_MODEL (ไม่บังคับ ค่าเริ่มต้น gemini-3.5-flash-lite)
 * ไม่ตั้ง GEMINI_API_KEY → บอตกลับไปใช้ Gemini ผ่าน n8n แบบเดิม (แปลคำสั่งอย่างเดียว)
 */
export interface BotAI {
  json(system: string, text: string, schema: unknown): Promise<unknown>;
  write(system: string, text: string): Promise<string>;
}

async function call(key: string, model: string, body: unknown, timeoutMs: number): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
  } finally { clearTimeout(t); }
}

export function geminiFromEnv(): BotAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  return {
    async json(system, text, schema) {
      const out = await call(key, model, {
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema },
      }, 12000);
      return JSON.parse(out);
    },
    async write(system, text) {
      return call(key, model, {
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 900 },
      }, 15000);
    },
  };
}

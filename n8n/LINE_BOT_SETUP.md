# ตั้งค่าแชตบอต LINE (ICO / ITL / IT Manager)

แชตบอตอยู่ใน LINE OA เดียวกับที่ส่งแจ้งงาน ใช้ได้เฉพาะเจ้าหน้าที่ที่ "เชื่อม LINE" จากเว็บแล้ว

```
LINE OA ──webhook (https)──► Vercel /api/line/webhook   ตรวจลายเซ็น LINE
                                   │ ส่งต่อ (http IP:Port ได้)
                                   ▼
                         n8n "ICT · LINE Bot"
                           ├─ ICT API · event  ──► Vercel /api/bot  ──► Supabase
                           ├─ (ข้อความอิสระ) Gemini ตีความ → ICT API · intent
                           └─ ตอบกลับ LINE (reply API — ไม่เสียโควตาข้อความ)
```

- ตรรกะทั้งหมด (สิทธิ์ตามบทบาท, เรียงงาน, อนุมัติ/ตีกลับ, แนบลายเซ็น) อยู่ที่ `src/lib/bot/core.ts` ใช้กฎเดียวกับหน้าเว็บ
- Gemini ทำได้แค่ตีความข้อความ — การเปลี่ยนข้อมูลจากข้อความอิสระจะมีการ์ด "ยืนยัน" ทุกครั้ง
- ตอบเฉพาะแชต 1:1 (ไม่ตอบในกลุ่ม)

---

## 1) Supabase
รัน `supabase/migrations/011_line_bot.sql` ใน SQL Editor (รันหลัง 010)

## 2) Vercel → Settings → Environment Variables
| ชื่อ | ค่า |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` (**ห้าม** ใส่ NEXT_PUBLIC_ นำหน้า) |
| `BOT_API_SECRET` | รหัสสุ่มยาว ≥ 32 ตัว (ใช้ร่วมกับ n8n) เช่น จาก `openssl rand -hex 24` |
| `LINE_CHANNEL_SECRET` | LINE Developers → Channel → Basic settings → Channel secret |
| `N8N_BOT_WEBHOOK_URL` | `http://<IP>:<Port>/webhook/ict-line-bot` (Production URL ของโหนดแรกใน flow บอต) |
| `APP_BASE_URL` | `https://ict-service.vercel.app` (URL จริงของเว็บ) |
| `NEXT_PUBLIC_LINE_OA_URL` | ลิงก์เพิ่มเพื่อน OA เช่น `https://line.me/R/ti/p/@123abcd` (แสดงในหน้าต่าง "เชื่อม LINE") |

ตั้งค่าแล้ว **Redeploy** ให้ค่าใหม่มีผล

## 3) n8n
1. Credentials (Header Auth) — สร้าง 3 ตัว
   - **ICT Bot Secret** — Name `x-ict-bot-secret`, Value = `BOT_API_SECRET` เดียวกับ Vercel
   - **LINE Messaging API** — มีอยู่แล้วจาก flow แจ้งงาน (Name `Authorization`, Value `Bearer <Channel access token>`)
   - **Gemini API** — Name `x-goog-api-key`, Value = API key จาก Google AI Studio
2. Import `n8n/ICT_LINE_Bot.json` → เลือก credential ให้ทุกโหนด → แก้ URL `https://ict-service.vercel.app` ถ้าโดเมนไม่ตรง → **Activate**
3. Import `n8n/Automation_ICT_Email_LINE_Flow.json` ใหม่ (มีโหนด "ดึงผู้รับ LINE" + ปุ่มอนุมัติ/ตีกลับในการ์ด) → เลือก credential "ICT Bot Secret" ให้โหนด "ดึงผู้รับ LINE"
   - ผู้รับแจ้งงานมาจากคนที่ "เชื่อม LINE" แล้ว แยกตามบทบาท — `LINE_TO` ในโค้ดเป็นค่าสำรอง ไม่ต้องใส่ก็ได้
4. โหนด "สรุปตอนเช้า" ปิดไว้ก่อน — กำหนดเวลาแล้วค่อยเปิด (ส่งเฉพาะคนที่มีงานค้าง)

## 4) LINE Developers (Messaging API channel เดิม)
- Webhook URL: `https://ict-service.vercel.app/api/line/webhook` → กด **Verify** (ต้องได้ Success) → เปิด **Use webhook**
- LINE Official Account Manager → ตอบกลับอัตโนมัติ: **ปิด** "ข้อความตอบกลับอัตโนมัติ" (ไม่งั้นจะตอบซ้ำกับบอต)

## 5) Rich menu (เมนูใต้แชต) — ทำใน LINE Official Account Manager → ริชเมนู
เลือกเทมเพลต 6 ช่อง (หรือ 4 ช่อง) ตั้ง Action แต่ละช่อง:

| ช่อง | ประเภท | ค่า |
|---|---|---|
| งานของฉัน | ข้อความ | `งานของฉัน` |
| สรุปวันนี้ | ข้อความ | `สรุปวันนี้` |
| สรุปเดือนนี้ | ข้อความ | `สรุปเดือนนี้` |
| ค้นหาเคส | ข้อความ | `ค้นหาเคส` |
| ช่วยเหลือ | ข้อความ | `ช่วยเหลือ` |
| เปิดเว็บ | ลิงก์ | `https://ict-service.vercel.app/login?openExternalBrowser=1` |

## 6) เจ้าหน้าที่แต่ละคน (ครั้งเดียว)
1. แอด LINE OA เป็นเพื่อน
2. เข้าเว็บ → ปุ่ม **เชื่อม LINE** บนแถบบน → **สร้างรหัส 6 หลัก**
3. พิมพ์รหัสในแชต → บอตตอบ "เชื่อมบัญชีแล้ว" (หน้าต่างในเว็บเปลี่ยนเป็น "เชื่อมแล้ว" เอง)

## คำสั่งในแชต
- `งานของฉัน` — งานตามบทบาท เรียง: ด่วน/เลยกำหนด → ถูกตีกลับ → รอเรา (รอนานสุดก่อน) → สรุปงานที่รอคนอื่น
- พิมพ์เลขงาน เช่น `2612-1` — การ์ดรายละเอียด + ปุ่มอนุมัติ/ตีกลับ (ITL/IT MGR) + อัปเดตสถานะ
- `สรุปวันนี้` / `สรุปสัปดาห์นี้` / `สรุปเดือนนี้`
- ประโยคปกติ (Gemini): "อัปเดต 2612-1 รอของ PR เลข 4455", "อนุมัติ 2612-3", "เดือนนี้ปิดงานไปกี่งาน"
- `ยกเลิกเชื่อม LINE`

## ทดสอบโดยไม่ต้องมี LINE / Supabase
```
npm run test:bot
```

## แก้ปัญหา
- Verify ใน LINE ไม่ผ่าน → ตรวจ `LINE_CHANNEL_SECRET` แล้ว Redeploy Vercel
- บอตไม่ตอบ → Vercel → Logs ดู `/api/line/webhook` (n8n ตอบ 4xx = Header Auth ไม่ตรง / ส่งต่อไม่สำเร็จ = IP/Port หรือ firewall)
- ตอบว่า "ยังไม่ได้เชื่อมบัญชี" ทั้งที่เชื่อมแล้ว → ตรวจว่ารัน migration 011 และตั้ง `SUPABASE_SERVICE_ROLE_KEY` แล้ว

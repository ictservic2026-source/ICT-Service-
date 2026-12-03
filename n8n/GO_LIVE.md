# เตรียม n8n ก่อนย้ายระบบ (Go-live checklist)

n8n ของเรา: `https://pecan-magnifier-sister.ngrok-free.dev` (ngrok โดเมนคงที่ → https เปิดจากภายนอกได้)
- Webhook แจ้งงาน (อีเมล+LINE): `https://pecan-magnifier-sister.ngrok-free.dev/webhook/b6054835-5826-4787-85b3-7bb26d5ba185`
- Webhook แชตบอต: `https://pecan-magnifier-sister.ngrok-free.dev/webhook/ict-line-bot`
- เว็บส่งหา n8n พร้อม header `ngrok-skip-browser-warning` (ข้ามหน้าเตือนของ ngrok ฟรี)
- ngrok ต้องรันอยู่ตลอด ถ้าเครื่องที่รัน ngrok ปิด อีเมล/LINE จะไม่ออก (เว็บยังใช้ได้ แต่ขึ้นเตือนว่าส่งแจ้งเตือนไม่สำเร็จ)

ทำตามลำดับ ติ๊กทีละข้อ — ทุกข้อทำได้ก่อนวันย้าย ยกเว้นหมวด "วันย้าย"

## A. n8n ต้องถูกเรียกจาก Vercel ได้
- [ ] IP:Port ของ n8n เป็น **IP สาธารณะ** (ไม่ใช่ 192.168.x / 10.x) และ firewall เปิดพอร์ตนี้
      ทดสอบจากมือถือที่ใช้ 4G (ไม่ต่อ Wi-Fi บริษัท): เปิด `http://<IP>:<Port>/healthz` ต้องได้ `{"status":"ok"}`
- [ ] Credential (Header Auth) **ICT Bot Secret** — Name `x-ict-bot-secret`, Value = `BOT_API_SECRET`
- [ ] Credential **LINE Messaging API** — Name `Authorization`, Value `Bearer <Channel access token>` (token ใหม่ ไม่ใช่ตัวที่เคยหลุด)
- [ ] Credential **Gemini API** — Name `x-goog-api-key`
- [ ] Gmail credential ของ flow อีเมล ยังล็อกอินอยู่

## B. Flow แจ้งงาน (Automation_ICT_Email_LINE_Flow.json)
- [ ] Import ไฟล์ล่าสุด (Webhook ใช้ Header Auth แล้ว — เว็บส่งผ่าน /api/notify)
- [ ] โหนด Webhook → เลือก credential "ICT Bot Secret"
- [ ] โหนด "เตรียมข้อมูลอีเมล" → แก้ `ICT = { ico, itl, itm }` เป็นอีเมลจริงของแต่ละคน
- [ ] โหนด "ดึงผู้รับ LINE" → credential "ICT Bot Secret"
- [ ] โหนด "ส่ง LINE (แยกรายคน)" → credential "LINE Messaging API"
- [ ] Gmail ทุกโหนด → credential Gmail
- [ ] **Activate** แล้วคัดลอก Production URL ของ Webhook (ใช้ในข้อ D)

## C. Flow แชตบอต (ICT_LINE_Bot.json)
- [ ] Import → เลือก credential ทุกโหนด → Activate
- [ ] คัดลอก Production URL ของโหนด "LINE (ผ่าน Vercel)" (ใช้ในข้อ D)

## D. Vercel → Settings → Environment Variables แล้ว Redeploy
| ชื่อ | ค่า |
|---|---|
| `NEXT_PUBLIC_AUTOMATION_MODE` | `n8n` |
| `N8N_WEBHOOK_URL` | Production URL ของ Webhook flow แจ้งงาน (ข้อ B) |
| `N8N_BOT_WEBHOOK_URL` | Production URL ของ flow แชตบอต (ข้อ C) |
| `BOT_API_SECRET` | ค่าเดียวกับ credential ICT Bot Secret |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API |
| `LINE_CHANNEL_SECRET` | LINE Developers |
| `APP_BASE_URL` | URL เว็บจริง |
| `NEXT_PUBLIC_LINE_OA_URL` | ลิงก์เพิ่มเพื่อน OA |
- **ไม่ต้อง** ตั้ง `NEXT_PUBLIC_N8N_WEBHOOK_URL` (ถ้ามีอยู่ ให้ลบ)

## E. LINE
- [ ] Webhook URL = `https://<เว็บ>/api/line/webhook` → Verify ผ่าน → Use webhook: เปิด
- [ ] ปิดข้อความตอบกลับอัตโนมัติใน OA Manager · ตั้ง Rich menu (ดู LINE_BOT_SETUP.md)

## F. ทดสอบครบเส้นทางก่อนวันย้าย (ใช้งานทดสอบ 1 งาน แล้วยกเลิกทิ้ง)
1. แจ้งงานจากหน้าแรก ใส่อีเมลหัวหน้าเป็นอีเมลตัวเอง → ได้อีเมลขออนุมัติ + ผู้แจ้งได้อีเมลรับเรื่อง
2. กดอนุมัติจากอีเมล → ICO ได้อีเมล + LINE "งานใหม่"
3. ICO บันทึกงาน ส่ง ITL → ITL ได้ LINE พร้อมปุ่มอนุมัติ → กดอนุมัติในแชต
4. IT Manager ได้ LINE → กดอนุมัติ → ICO ได้ "รอปิดงาน" → ปิดงาน → ผู้แจ้งได้ลิงก์ประเมิน
5. ตรวจ PDF ใบงานมีลายเซ็นครบ · ดู n8n → Executions ไม่มีแดง
6. ยกเลิกงานทดสอบ (IT Manager → ยกเลิกงาน) หรือแจ้งผมให้ลบด้วย SQL

## วันย้าย
1. ปิดฟอร์ม Google เดิม (ไม่รับคำตอบ) และปิด automation เดิมของชีท (Apps Script / Make) — กันส่งอีเมลซ้ำ 2 ระบบ
2. Export ชีทล่าสุดเป็น CSV → สร้าง SQL นำเข้าแบบ "เพิ่มอย่างเดียว" → รันใน SQL Editor
   (การนำเข้าด้วย SQL ไม่ส่งอีเมล/LINE — ไม่มีใครถูกแจ้งเตือนย้อนหลัง)
3. เปิด Dashboard ตรวจยอด ก.ค.–ปัจจุบัน
4. แจ้งพนักงาน: ลิงก์แจ้งงานใหม่ + เจ้าหน้าที่กด "เชื่อม LINE"

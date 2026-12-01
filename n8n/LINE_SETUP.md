# ตั้งค่า n8n: อีเมล + LINE แยกรายคน (ICO / ITL / IT MGR)

ไฟล์: `Automation_ICT_Email_LINE_Flow.json` คือ flow อีเมลเดิมทั้งหมด และเพิ่มอีก 2 โหนดต่อจาก "เตรียมข้อมูลอีเมล"
- **เตรียมข้อความ LINE**: เลือกว่าใครต้องได้รับข้อความ แล้วสร้างการ์ด Flex พร้อมปุ่มเปิดงาน
- **ส่ง LINE (แยกรายคน)**: ส่งผ่าน LINE push API ถ้าส่ง LINE ไม่สำเร็จ อีเมลยังส่งได้ตามปกติ

Webhook ใช้ path เดิม จึงไม่ต้องแก้ `NEXT_PUBLIC_N8N_WEBHOOK_URL` ในเว็บ

## ใครได้รับข้อความเมื่อไร

| เหตุการณ์ | ผู้รับ | ปุ่มในการ์ดพาไปที่ |
|---|---|---|
| หัวหน้างานอนุมัติ | ICO | `/ico?open=<เลขที่งาน>` |
| ICO ส่งให้ ITL ตรวจ | ITL | `/itl?open=<เลขที่งาน>` |
| ICO ส่งตรง ITL | ITL | `/itl?open=<เลขที่งาน>` |
| ITL อนุมัติ ส่ง IT MGR | IT MGR | `/itm?open=<เลขที่งาน>` |
| IT MGR อนุมัติ (รอปิดงาน) | ICO | `/ico?open=<เลขที่งาน>` |
| ตีกลับ ICO / ตีกลับ ITL | ICO / ITL | หน้างานของคนนั้น |
| IT MGR ยกเลิกงาน | ICO | `/ico?open=<เลขที่งาน>` |
| ผู้แจ้งส่งแบบประเมิน | ทั้ง 3 คน | `/dashboard` |

ลิงก์ทุกอันมี `openExternalBrowser=1` ต่อท้าย กดแล้วจะเปิดใน Chrome หรือ Safari ของมือถือแทนเบราว์เซอร์ใน LINE ทำให้ "จดจำการเข้าสู่ระบบ" ใช้ได้ ถ้ายังไม่ได้เข้าสู่ระบบ เว็บจะพาไปหน้าเข้าสู่ระบบก่อน แล้วเปิดงานนั้นต่อให้ทันที

## ขั้นตอนตั้งค่า

1. **ออก Channel access token ใหม่** ใน LINE Developers › Messaging API แล้วยกเลิก token เดิม เพราะ token เดิมอยู่ในไฟล์ flow ที่ถูกส่งต่อไปแล้ว
2. **สร้าง Credential ใน n8n:** เลือกชนิด *Header Auth* ตั้งชื่อ `LINE Messaging API`
   - Name: `Authorization`
   - Value: `Bearer <token ใหม่>`
3. **Import flow:** Import `Automation_ICT_Email_LINE_Flow.json` แล้วเปิดโหนด "ส่ง LINE (แยกรายคน)" เลือก credential ที่สร้างในข้อ 2 (โหนด Gmail ใช้ credential เดิม)
4. **ใส่ LINE userId:** เปิดโหนด "เตรียมข้อความ LINE" แล้วใส่ userId ของแต่ละคนใน `LINE_TO` (ขึ้นต้นด้วย U ตามด้วยอักขระ 32 ตัว)
   - **วิธีหา userId:** ให้ ICO, ITL และ IT MGR แต่ละคนพิมพ์อะไรก็ได้ถึงบอทในแชตส่วนตัว แล้วเปิด Executions ของ flow "ICT Automation Link +AI BOT" ที่โหนด `Code in JavaScript4` ค่า `chatId` คือ userId ของคนนั้น
   - ทุกคนต้องเพิ่มบอทเป็นเพื่อนก่อน ไม่อย่างนั้น push จะไม่ถึง
5. **เปิดใช้งาน:** ปิด workflow อีเมลตัวเดิม เพราะ path webhook ซ้ำกัน แล้วกด Active ที่ flow ใหม่
6. **ปิด flow แจ้งเตือนเก่า:** ใน "ICT Automation Link +AI BOT" ส่วน Schedule Trigger ที่ดึง Gmail ไปส่ง LINE กลุ่ม เป็นของระบบ Google Form เดิม ถ้ายังเปิดไว้จะได้ข้อความซ้ำหรือข้อความเก่า ส่วนบอทตอบคำถามจะย้ายไปอ่าน Supabase ในรอบถัดไป

## ทดสอบ

ส่งคำขอจากหน้าแรกของเว็บ แล้วกดอนุมัติจากลิงก์หัวหน้างาน ICO ต้องได้การ์ด "งานใหม่ หัวหน้าอนุมัติแล้ว" ใน LINE

ถ้าไม่มีข้อความเข้า ให้ดู Execution ที่โหนด "ส่ง LINE": ถ้าขึ้น 401 แปลว่า token ผิด ถ้าขึ้น 400 แปลว่า userId ผิด

ข้อความ push ใช้โควตารายเดือนของ LINE OA ตามแพ็กเกจที่ใช้อยู่

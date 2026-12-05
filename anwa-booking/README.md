# ระบบจองคิวร้าน Anwa (LINE Rich Menu + LIFF)

ลำดับ: ริชเมนู → เลือกวัน → เวลา → บริการ → ยืนยัน + ข้อตกลง → QR พร้อมเพย์ + แนบสลิป (ภายใน 10 นาที)

- จองได้ล่วงหน้าไม่เกิน 14 วัน และต้องจองก่อนเวลาเริ่มอย่างน้อย 2 ชม.
- 1 ช่องเวลา = 1 คิว (ล็อกช่องไว้ระหว่างรอโอน)
- ลูกค้าออกจากหน้าชำระเงิน → ส่ง LINE เตือนพร้อมปุ่มกลับ / ใกล้หมดเวลา (เหลือ 3 นาที) → เตือน / หมดเวลา → แจ้งยกเลิก
- กดริชเมนูอีกครั้ง → กลับไปหน้าชำระเงินของคิวเดิมอัตโนมัติ
- เจ้าของร้านได้รับ LINE **เฉพาะคิวที่โอนและแนบสลิปแล้ว** (พร้อมรูปสลิป) · ดูคิวทั้งหมดที่ `/admin.html`

## ติดตั้ง
1. **Supabase**: สร้างโปรเจกต์ → SQL Editor รัน `supabase/migrations/001_init.sql`
2. **LINE**: ใน Provider เดียวกัน มี (ก) Messaging API channel ของ OA → เอา Channel access token
   (ข) LINE Login channel → สร้าง LIFF (Size: Full, Scope: `openid profile`, Endpoint: URL Vercel ของคุณ)
3. **Vercel**: import โฟลเดอร์นี้ ใส่ค่าใน `.env.example` เป็น Environment Variables แล้ว deploy
4. **cron ทุก 1 นาที**: รันคำสั่ง `cron.schedule` ที่คอมเมนต์ไว้ท้ายไฟล์ SQL (แก้ URL และ CRON_SECRET)
5. **ริชเมนู**: `npm install && LINE_CHANNEL_ACCESS_TOKEN=... LIFF_ID=... MAP_URL=... npm run richmenu`
   - แตะส่วนบน (แบนเนอร์) = จองคิว · ราคาต่อขนตา / ราคาเล็บ = ส่งข้อความ (ตั้งตอบกลับอัตโนมัติใน OA) · แผนที่ร้าน = เปิด Google Maps
6. หา `OWNER_LINE_USER_ID`: ดูได้ที่ LINE Developers → Messaging API channel → Basic settings → "Your user ID"

แก้เวลาเปิด-ปิด วันหยุด มัดจำ ได้ที่ Environment Variables · แก้ข้อตกลงใน `public/app.js` (renderConfirm)

ทดสอบ: `npm test`

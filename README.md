# ตุ๋ยดุ้ย

ผู้ช่วยส่วนตัวภาษาไทยใน LINE สำหรับใช้เอง ครอบครัว และเพื่อน คุยได้เป็นธรรมชาติ จำเรื่องสำคัญ ตั้งเตือนตามเวลาไทย อ่านรูปกับไฟล์ และลบข้อมูลเองได้

โปรเจกต์นี้เป็น Phase 1 ที่พร้อม deploy บน Vercel (serverless) ใช้ PostgreSQL เป็นที่เก็บข้อมูล และใช้ Vercel Blob เมื่อต้องการเก็บไฟล์จริง

## สิ่งที่ทำให้ได้

- คุยภาษาไทยด้วยเพอร์โซนา "ตุ๋ยดุ้ย" พร้อมบริบทบทสนทนาล่าสุดและความจำถาวร (`จำไว้ว่า ...`)
- เตือนความจำแบบภาษาพูด: `บ่ายสาม`, `2 ทุ่ม`, `พรุ่งนี้เช้า`, `ศุกร์หน้า`, `ทุกวันที่ 25`, รายวัน รายสัปดาห์ รายเดือน
- โหมดด่วน (`ด่วน`, `ห้ามพลาด`) จะทวงซ้ำทุก 15 นาทีจนกว่าจะกดเรียบร้อย หรือครบจำนวนครั้ง
- ปุ่ม **เรียบร้อย** และ **เลื่อน 1 ชม.** รวมถึงสั่งในแชทได้ เช่น `มีเตือนอะไรบ้าง`, `เลื่อนเตือน...เป็น...`, `ยกเลิกเตือน...`
- จดโน้ต ส่งรูป หรือไฟล์ (ข้อความ, PDF, Word) แล้วค้นทีหลังเป็นภาษาไทย
- ลบรายการเดียว หรือ `ลบข้อมูลทั้งหมด` ซึ่งต้องยืนยันก่อน
- สรุปเช้าค่าเริ่มต้น 08:00 น. เวลาไทย เปลี่ยนได้ในแชท (`ตั้งสรุปเช้าเป็น 07:30`)

เวลาทั้งหมดเป็น Asia/Bangkok (UTC+7)

## API

| Method | Path | หน้าที่ |
| --- | --- | --- |
| GET | `/` | หน้าสถานะภาษาไทย |
| GET | `/api/health` | `{"ok":true,"service":"tuidui"}` |
| POST | `/api/webhook` | LINE webhook ตรวจลายเซ็น `x-line-signature` |
| GET, POST | `/api/cron/reminders` | ส่งเตือนที่ถึงเวลา ต้องมี `CRON_SECRET` |
| GET, POST | `/api/cron/morning-summary` | ส่งสรุปเช้า ต้องมี `CRON_SECRET` |

Cron รับอย่างใดอย่างหนึ่ง:

- `Authorization: Bearer <CRON_SECRET>` (แบบที่ Vercel Cron ส่งให้)
- `x-cron-secret: <CRON_SECRET>`

## ตัวแปรสภาพแวดล้อม

คัดลอกจาก `.env.example`

| ตัวแปร | จำเป็น | ความหมาย |
| --- | --- | --- |
| `LINE_CHANNEL_SECRET` | ใช่ | Channel secret จาก LINE Developers |
| `LINE_CHANNEL_ACCESS_TOKEN` | ใช่ | Channel access token (long-lived) |
| `DATABASE_URL` | ใช่ | PostgreSQL เช่น Neon, Vercel Postgres, หรือ Supabase ถ้าไม่ใส่ จะใช้ `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, แล้ว `POSTGRES_URL_NON_POOLING` ตามลำดับ |
| `CRON_SECRET` | ใช่ | รหัสลับสำหรับเรียก cron |
| `GEMINI_API_KEY` | แนะนำ | คีย์ Google AI Studio เมื่อ `AI_PROVIDER=gemini` |
| `AI_PROVIDER` | ไม่ | `gemini` (ค่าเริ่มต้น), `openai`, หรือ `openrouter` |
| `AI_MODEL` | ไม่ | ค่าเริ่มต้น `gemini-3.5-flash-lite` |
| `AI_VISION_MODEL` | ไม่ | โมเดลสำหรับรูปและ PDF ที่ไม่มีข้อความ ถ้าไม่ใส่จะใช้ `AI_MODEL` |
| `AI_MAX_OUTPUT_TOKENS` | ไม่ | ค่าเริ่มต้น 700 เพื่อประหยัดโควต้า |
| `OPENAI_API_KEY` | เมื่อใช้ OpenAI | |
| `OPENROUTER_API_KEY` | เมื่อใช้ OpenRouter | อย่าลืมตั้ง `AI_MODEL` ให้เป็นโมเดลของค่ายนั้น |
| `BLOB_READ_WRITE_TOKEN` | ไม่ | ถ้าไม่ใส่ บอทยังทำงานได้ และเก็บคำสรุปไว้ใน Postgres |
| `BLOB_ACCESS` | ไม่ | `public` (ค่าเริ่มต้นของ token แบบ read-write) หรือ `private` |
| `MORNING_SUMMARY_DEFAULT` | ไม่ | ค่าเริ่มต้น `08:00` |

ตารางถูกสร้างอัตโนมัติตอนคำขอแรก (`CREATE TABLE IF NOT EXISTS`) ไม่ต้องรัน migration เอง

ถ้ายังไม่มี `BLOB_READ_WRITE_TOKEN` รูปและไฟล์จะไม่ถูกอัปโหลด แต่ข้อความที่อ่านได้กับคำสรุปยังถูกบันทึก และค้นหาได้

การใช้ AI ถูกคุมให้ประหยัดโควต้าฟรี: จำกัดจำนวน token, ปิด thinking เมื่อโมเดลรองรับ, และดึงข้อความจาก PDF ก่อนสรุป แทนการส่งไฟล์ทั้งก้อนถ้าอ่านตัวอักษรได้

## ตั้งค่า LINE

1. เปิด [LINE Developers](https://developers.line.biz/) แล้วสร้าง Provider กับ Messaging API channel
2. ที่แท็บ Messaging API กด Issue channel access token แล้วนำ secret กับ token ไปใส่ env
3. ปิด Auto-reply และ Greeting message ของ LINE Official Account (ไม่ให้ทับข้อความของบอท)
4. เปิด Use webhook แล้วใส่ `https://<โดเมน>/api/webhook`
5. กด Verify หลัง deploy แล้วเพิ่มบอทเป็นเพื่อนเพื่อทดลอง

## ฐานข้อมูล

แนะนำสร้าง Postgres ผ่าน Vercel Marketplace (Neon) แล้วให้แพลตฟอร์มใส่ `DATABASE_URL` ให้โปรเจกต์

ใช้สตริงเชื่อมต่อแบบมี SSL ได้ ทั้ง Neon, Vercel Marketplace Postgres และ Supabase

## Deploy บน Vercel

1. นำ repo นี้เข้า Vercel แล้วเลือกเฟรมเวิร์ก Next.js
2. ใส่ env จากตารางด้านบน ทั้ง Production และ Preview
3. Deploy
4. ตั้ง webhook ของ LINE เป็น URL ของ deployment
5. เปิด `/api/health` ควรได้ `{"ok":true,"service":"tuidui"}`

## Cron บนแผน Hobby

แผน Hobby ของ Vercel ตั้ง cron ใน `vercel.json` ได้แบบวันละครั้งเท่านั้น โปรเจกต์นี้จึงตั้งไว้สองงาน ตอน 01:00 UTC ซึ่งตรงกับ 08:00 น. เวลาไทย:

- `/api/cron/morning-summary` ส่งสรุปเช้าให้คนที่ตั้งเวลาไว้ไม่เกิน 08:00 และยังไม่ได้ส่งในวันนั้น
- `/api/cron/reminders` เป็นตาข่ายสำรองวันละครั้ง ไม่พอสำหรับเตือนระหว่างวัน

เพื่อให้เตือนตรงเวลา ให้ใช้ cron ภายนอกฟรี เช่น [cron-job.org](https://cron-job.org) ยิงทุก 1 นาที:

```bash
curl -X POST "https://<โดเมน>/api/cron/reminders" \
  -H "Authorization: Bearer <CRON_SECRET>"

curl -X POST "https://<โดเมน>/api/cron/morning-summary" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

เรียกสรุปเช้าทุกนาทีได้ปลอดภัย ระบบจะส่งก็ต่อเมื่อถึงเวลาที่ผู้ใช้ตั้งไว้ และยังไม่เคยส่งในวันนั้น (เวลาไทย) งานเตือนส่งเฉพาะรายการที่ถึงเวลา และกันการส่งซ้ำด้วยคีย์ของรอบนั้น

ใส่ `CRON_SECRET` ใน Vercel ด้วย ไม่งั้นทั้ง Vercel Cron และ cron ภายนอกจะถูกปฏิเสธ

## รันในเครื่อง

```bash
npm install
cp .env.example .env.local
npm test
npm run typecheck
npm run dev
```

ทดสอบอัตโนมัติใช้ repository ในหน่วยความจำ จึงไม่ต้องมีฐานข้อมูลก็รัน `npm test` ได้

## คำสั่งที่ใช้บ่อย

- `เตือนฉันพรุ่งนี้เช้าไปหาหมอ`
- `เตือนด่วน 2 ทุ่มกินยา`
- `ทุกวันที่ 25 จ่ายค่าบัตร`
- `มีเตือนอะไรบ้าง`
- `เลื่อนเตือนไปหาหมอเป็นศุกร์หน้าบ่ายสาม`
- `ยกเลิกเตือนไปหาหมอ`
- `จำไว้ว่า ฉันแพ้กุ้ง` แล้วถาม `จำได้ไหมว่าฉันแพ้อะไร`
- `จดไว้ว่า สูตรส้มตำของแม่` แล้วถาม `หาโน้ตส้มตำ`
- `หารูป...` / `หาไฟล์...`
- `ตั้งสรุปเช้าเป็น 07:30` / `ปิดสรุปเช้า`
- `ลบความจำ ...` / `ลบโน้ต ...`
- `ลบข้อมูลทั้งหมด` แล้วพิมพ์ `ยืนยัน` หรือกดปุ่ม

`ศุกร์นี้` หมายถึงศุกร์ของสัปดาห์นี้ (สัปดาห์เริ่มวันจันทร์) ส่วน `ศุกร์หน้า` หมายถึงศุกร์ของสัปดาห์ถัดไปถ้าศุกร์นี้ยังมาไม่ถึง

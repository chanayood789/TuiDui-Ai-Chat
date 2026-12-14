# ตุ๋ยดุ้ย

ผู้ช่วยส่วนตัวภาษาไทยใน LINE สำหรับใช้เอง ครอบครัว และเพื่อน คุยได้เป็นธรรมชาติ จำเรื่องสำคัญ ตั้งเตือนตามเวลาไทย อ่านรูปกับไฟล์ และลบข้อมูลเองได้

โปรเจกต์นี้เป็น Phase 1 ที่พร้อม deploy บน Vercel (serverless) ใช้ PostgreSQL เป็นที่เก็บข้อมูล และใช้ Cloudflare R2 แบบ private เมื่อต้องการเก็บไฟล์จริง

## สิ่งที่ทำให้ได้

- คุยภาษาไทยด้วยเพอร์โซนา "ตุ๋ยดุ้ย" พร้อมบริบทบทสนทนาล่าสุดและความจำถาวร (`จำไว้ว่า ...`)
- เตือนความจำแบบภาษาพูด: `บ่ายสาม`, `2 ทุ่ม`, `พรุ่งนี้เช้า`, `ศุกร์หน้า`, `ทุกวันที่ 25`, รายวัน รายสัปดาห์ รายเดือน
- โหมดด่วน (`ด่วน`, `ห้ามพลาด`) จะทวงซ้ำทุก 15 นาทีจนกว่าจะกดเรียบร้อย หรือครบจำนวนครั้ง
- ปุ่ม **เรียบร้อย** และ **เลื่อน 1 ชม.** รวมถึงสั่งในแชทได้ เช่น `มีเตือนอะไรบ้าง`, `เลื่อนเตือน...เป็น...`, `ยกเลิกเตือน...`
- ส่งรูปหรือไฟล์ (ข้อความ, PDF, Word) ทาง LINE แล้วเก็บเข้า Cloudflare R2 แบบ Private และเพิ่มรายการในคลังอัตโนมัติทันที พร้อมค้นทีหลังเป็นภาษาไทย
- รูปภาพจะถูกเก็บเข้าคลังตั้งแต่รับเข้า ส่วนปุ่มติดตามใช้สำหรับวิเคราะห์รูปหรือตั้งเตือน ไม่ต้องกดบันทึกซ้ำ
- ลบรายการเดียว หรือ `ลบข้อมูลทั้งหมด` ซึ่งต้องยืนยันก่อน
- สรุปเช้าค่าเริ่มต้น 08:00 น. เวลาไทย เปลี่ยนได้ในแชท (`ตั้งสรุปเช้าเป็น 07:30`)

เวลาทั้งหมดเป็น Asia/Bangkok (UTC+7)

## API

| Method | Path | หน้าที่ |
| --- | --- | --- |
| GET | `/` | หน้าสถานะภาษาไทย |
| GET | `/app` | แอปมือถือ วันนี้ / คลัง / ตั้งค่า เข้าด้วยลิงก์เซ็นหรือ LINE LIFF |
| GET | `/api/health` | ตรวจ PostgreSQL จริงและสถานะการตั้งค่า LINE, Cron, AI, Search, Backup |
| POST | `/api/webhook` | LINE webhook ตรวจลายเซ็น `x-line-signature` |
| GET | `/api/files/[...path]` | ดาวน์โหลดไฟล์ private ด้วย signed URL อายุ 7 วัน |
| GET, POST | `/api/cron/reminders` | ส่งเตือนที่ถึงเวลา ต้องมี `CRON_SECRET` |
| GET, POST | `/api/cron/morning-summary` | ส่งสรุปเช้า ต้องมี `CRON_SECRET` |
| POST | `/api/admin/rich-menu` | สร้าง Rich Menu แล้วตั้งเป็นค่าเริ่มต้น ต้องมี `CRON_SECRET` |
| GET, POST, PATCH, DELETE | `/api/app/*` | ข้อมูลแอป ต้องมีโทเคนลิงก์หรือยืนยัน LIFF |

Cron รับอย่างใดอย่างหนึ่ง:

- `Authorization: Bearer <CRON_SECRET>` (แบบที่ Vercel Cron ส่งให้)
- `x-cron-secret: <CRON_SECRET>`

## ตัวแปรสภาพแวดล้อม

คัดลอกจาก `.env.example`

| ตัวแปร | จำเป็น | ความหมาย |
| --- | --- | --- |
| `LINE_CHANNEL_SECRET` | ใช่ | Channel secret จาก LINE Developers |
| `LINE_CHANNEL_ACCESS_TOKEN` | ใช่ | Channel access token (long-lived) |
| `PGSSL_REJECT_UNAUTHORIZED` | ไม่ | เปิดการตรวจใบรับรอง TLS ของ PostgreSQL (ค่าเริ่มต้น `false` เพื่อคงความเข้ากันได้; ตั้ง `true` เมื่อยืนยันว่าใบรับรองของผู้ให้บริการเชื่อถือได้) |\n| `DATABASE_URL` | ใช่ | PostgreSQL เช่น Neon, Vercel Postgres, หรือ Supabase ถ้าไม่ใส่ จะใช้ `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, แล้ว `POSTGRES_URL_NON_POOLING` ตามลำดับ |
| `CRON_SECRET` | ใช่ | รหัสลับสำหรับเรียก cron |
| `GEMINI_API_KEY` | แนะนำ | คีย์ Google AI Studio เมื่อ `AI_PROVIDER=gemini` |
| `GEMINI_API_KEYS` | ไม่ | รายการคีย์ คั่นด้วยจุลภาคหรือขึ้นบรรทัดใหม่ ถ้ามีจะถูกใช้ก่อน `GEMINI_API_KEY` ระบบลองคีย์ถัดไปเมื่อเจอ 429, 401 หรือ 403 |
| `GEMINI_API_KEY_2` | ไม่ | คีย์สำรองหลัง `GEMINI_API_KEY` ชื่อ `GEMINI_API_KEY2` (ไม่มีขีดล่าง) ก็ใช้ได้ เช่นเดียวกันถึง `_5` / `5` |
| `AI_PROVIDER` | ไม่ | `gemini` (ค่าเริ่มต้น), `openai`, หรือ `openrouter` |
| `AI_MODEL` | ไม่ | โมเดลเร็วค่าเริ่มต้น `gemini-3.1-flash-lite` |
| `AI_SMART_MODEL` | ไม่ | โมเดลคิดลึกค่าเริ่มต้น `gemini-4-hydrogen` |
| `AI_FALLBACK_MODELS` | ไม่ | ลำดับสำรองเมื่อโมเดลใช้ไม่ได้ โควต้าเต็ม หรือล่ม ค่าเริ่มต้น `gemini-3.5-flash-lite,gemini-4-hydrogen` |
| `AI_VISION_MODEL` | ไม่ | โมเดลสำหรับรูปและ PDF ที่ไม่มีข้อความ ถ้าไม่ใส่จะใช้ `AI_MODEL` |
| `AI_MAX_OUTPUT_TOKENS` | ไม่ | ค่าเริ่มต้น 1024 แชทและการค้นใช้ได้อย่างน้อย 1024 โหมดคิดลึกและ `/pro` ใช้อย่างน้อย 2048 |
| `APP_BASE_URL` | ไม่ | โดเมนสาธารณะสำหรับปุ่มเปิด `/app` ถ้าไม่ใส่จะใช้โดเมนของ Vercel |
| `NEXT_PUBLIC_LIFF_ID` | ไม่ | LIFF ID ถ้าต้องการให้เปิด `/app` ใน LINE แล้วเข้าสู่ระบบอัตโนมัติ |
| `LINE_LIFF_CHANNEL_ID` | ไม่ | channel id สำหรับตรวจ LIFF ID token ถ้าไม่ใส่จะใช้ส่วนหน้าของ `NEXT_PUBLIC_LIFF_ID` |
| `OPENAI_API_KEY` | เมื่อใช้ OpenAI | |
| `OPENROUTER_API_KEY` | เมื่อใช้ OpenRouter | อย่าลืมตั้ง `AI_MODEL` ให้เป็นโมเดลของค่ายนั้น |
| `R2_ACCOUNT_ID` | ไม่ | Cloudflare Account ID สำหรับ R2 |
| `R2_ACCESS_KEY_ID` | ไม่ | Access Key ID ของ R2 API Token |
| `R2_SECRET_ACCESS_KEY` | ไม่ | Secret Access Key ของ R2 API Token |
| `R2_BUCKET_NAME` | ไม่ | ชื่อ bucket เช่น `tuidui-files`; bucket ต้องเป็น private |\n| `BACKUP_ENCRYPTION_KEY` | ไม่ (จำเป็นเมื่อเปิด Backup) | คีย์แยกสำหรับเข้ารหัส PostgreSQL backup สร้างด้วย `openssl rand -hex 32` ห้ามใช้ซ้ำกับ `CRON_SECRET` |
| `MORNING_SUMMARY_DEFAULT` | ไม่ | ค่าเริ่มต้น `08:00` |

ตารางถูกสร้างอัตโนมัติตอนคำขอแรก (`CREATE TABLE IF NOT EXISTS`) ไม่ต้องรัน migration เอง

ถ้ายังไม่ได้ตั้งค่า R2 ครบ รูปและไฟล์จะไม่ถูกอัปโหลด แต่ข้อความที่อ่านได้กับคำสรุปยังถูกบันทึก และค้นหาได้

### ขีดจำกัดพื้นที่ Cloudflare R2

ระบบจำกัดการใช้งาน bucket ที่ตั้งใน `R2_BUCKET_NAME` ไว้ที่ **9.5 GB (9,500,000,000 bytes)** โดยตรวจขนาดรวมของ object ใน bucket ก่อนทุกการอัปโหลด หากไฟล์ใหม่จะทำให้เกินเพดาน หรือพื้นที่ถึงเพดานแล้ว ระบบจะปฏิเสธการอัปโหลดและแจ้งให้ลบไฟล์เก่าก่อน หากตรวจสอบยอดพื้นที่จาก R2 ไม่ได้ ระบบจะปิดการอัปโหลดไว้ก่อนเพื่อป้องกันค่าใช้จ่าย การตรวจและอัปโหลดถูกครอบด้วย PostgreSQL advisory lock เพื่อป้องกันคำขออัปโหลดพร้อมกันจากแอปนี้แย่งพื้นที่เดียวกัน

ข้อจำกัดนี้คุมเฉพาะ bucket ที่แอปเชื่อมต่อ ไม่ได้รวม bucket อื่นใน Cloudflare account และไม่ใช่การรับประกันว่าจะไม่มีค่าใช้จ่ายจากการใช้ R2 ส่วนอื่น เช่น เกินโควตา operations หรือใช้ Infrequent Access storage

การใช้ AI ถูกคุมให้ประหยัดโควต้าฟรี: โหมดอัตโนมัติใช้ `gemini-3.1-flash-lite` สำหรับแชททั่วไป และสลับไป `gemini-4-hydrogen` เมื่อคำถามซับซ้อนหรือขึ้นต้นด้วย `/pro` ถ้ามีหลายคีย์ ระบบสลับคีย์เมื่อเจอ 429, 401 หรือ 403 ก่อนเปลี่ยนโมเดล และพักคีย์ที่โดน 429 ประมาณ 60 วินาที ถ้าเจอ 403, 404, 429, 503, 504 หรือหมดเวลา ระบบลองโมเดลถัดไปใน `AI_FALLBACK_MODELS` แล้วจึงค่อยใช้ OpenRouter หรือ OpenAI ถ้าตั้งคีย์ไว้ คำถามที่ต้องใช้ข้อมูลสดจะเปิด Google Search ของ Gemini ถ้าโมเดลนั้นไม่รองรับการค้น หรือตอบ 403, 404, 429 ระบบลองโมเดลถัดไปแบบค้นต่อ และถ้าทุกโมเดลปฏิเสธการค้น จะตอบโดยไม่ค้นเน็ต แล้วแนบแหล่งอ้างอิงไม่เกิน 2 แหล่งท้ายคำตอบเมื่อค้นได้

## แอป `/app`

เปิดจากลิงก์ที่บอทส่งในแชท (`/app?t=...`) ลิงก์เซ็นด้วย HMAC-SHA256 จาก `LINE_CHANNEL_SECRET` (หรือ `CRON_SECRET` ถ้าไม่มี secret ของ LINE) อายุ 7 วัน ภายใน LINE LIFF ถ้าตั้ง `NEXT_PUBLIC_LIFF_ID` แอปจะยืนยัน ID token กับ LINE แล้วเข้าได้เลย

ในแอปมีสามแท็บ: วันนี้, คลังโน้ต/รูป/PDF, และตั้งค่า (ชื่อเล่น, สไตล์การคุย, สรุปเช้า, โหมด AI, ค้นเน็ต)

## Rich Menu

รูปเมนูอยู่ที่ `public/rich-menu.png` ขนาด 2500×1686 หลัง deploy ให้เรียกครั้งเดียว:

```bash
curl -X POST "https://<โดเมน>/api/admin/rich-menu" \
  -H "Authorization: Bearer <CRON_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"replace":true}'
```

`replace: true` จะลบ Rich Menu เก่าที่ชื่อมีคำว่า ตุ๋ยดุ้ย แล้วตั้งเมนูใหม่เป็นค่าเริ่มต้น คำตอบที่ได้คือ `{"ok":true,"richMenuId":"..."}`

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

เรียกสรุปเช้าทุกนาทีได้ปลอดภัย ระบบจะส่งก็ต่อเมื่อถึงเวลาที่ผู้ใช้ตั้งไว้ และยังไม่เคยส่งในวันนั้น (เวลาไทย) งานเตือนส่งเฉพาะรายการที่ถึงเวลา และกันการส่งซ้ำด้วยคีย์ของรอบนั้น; Cron เตือนจะสร้าง PostgreSQL backup แบบเข้ารหัสลง private R2 วันละครั้งเมื่อกำหนด `BACKUP_ENCRYPTION_KEY` และ R2 ครบ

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
- `เปิดหน้าวันนี้` / `เปิดคลังโน้ต` / `ตั้งค่า`
- `ค้นหา` หรือ `ข่าววันนี้` / `ราคาทอง` / `อากาศวันนี้`
- `/pro ช่วยวิเคราะห์เรื่องนี้` สำหรับโหมดคิดลึก
- `ลบความจำ ...` / `ลบโน้ต ...`
- `ลบข้อมูลทั้งหมด` แล้วพิมพ์ `ยืนยัน` หรือกดปุ่ม

`ศุกร์นี้` หมายถึงศุกร์ของสัปดาห์นี้ (สัปดาห์เริ่มวันจันทร์) ส่วน `ศุกร์หน้า` หมายถึงศุกร์ของสัปดาห์ถัดไปถ้าศุกร์นี้ยังมาไม่ถึง
\n\n## Monitoring และ Backup\n\nดูรายละเอียด Health Monitor, Operations API, Smart Retry, Scheduled Action management และวิธีกู้คืนฐานข้อมูลได้ที่ [`docs/operations-backup-recovery.md`](docs/operations-backup-recovery.md)\n
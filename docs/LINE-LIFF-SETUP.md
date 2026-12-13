# ตั้งค่า LINE LIFF สำหรับตุ๋ยดุ้ย

โค้ดแอปรองรับ LIFF อยู่แล้ว: เมื่อเปิด /app ผ่าน LIFF ใน LINE แอปจะอ่าน LINE ID token แล้วแลกเป็น session token ของผู้ใช้คนนั้น ข้อมูลแต่ละคนจะแยกด้วย LINE user ID ในฐานข้อมูลเดียวกัน

## 1. สร้าง LIFF app

1. เข้า LINE Developers Console (https://developers.line.biz/console/) แล้วเลือก Provider เดียวกับ Messaging API channel ของตุ๋ยดุ้ย
2. สร้างหรือเลือก LINE Login channel ภายใต้ Provider เดียวกัน (อย่าใช้ Messaging API channel ID แทน LINE Login channel ID)
3. เปิดแท็บ LIFF แล้วกด Add
4. ตั้งชื่อ เช่น ตุ๋ยดุ้ย Web App
5. เลือก Size เป็น Full
6. ตั้ง Endpoint URL เป็นโดเมน Production ของเว็บแอป ตามด้วย /app เช่น https://tuidui-ai-chat-mlpth1.vercel.app/app
7. เปิด Scope อย่างน้อย openid และ profile
8. เปิด Scan QR ตามต้องการ แล้วบันทึก
9. คัดลอก LIFF ID ที่ได้ (รูปแบบ xxxxxxxxxx-XXXXXXXX) และจด Channel ID ของ LINE Login channel

## 2. ตั้งค่า Vercel

เพิ่ม Environment Variables ใน Vercel Project > Settings > Environment Variables โดยเลือก Production (และ Preview หากต้องการทดสอบ):

- NEXT_PUBLIC_LIFF_ID = LIFF ID จากขั้นตอนที่ 1
- LINE_LIFF_CHANNEL_ID = Channel ID ของ LINE Login channel
- APP_BASE_URL = URL Production ของเว็บแอป เช่น https://tuidui-ai-chat-mlpth1.vercel.app

ห้ามนำ Channel Secret หรือ Access Token มาใส่ใน NEXT_PUBLIC_* และห้ามส่งค่าลับเหล่านี้ในแชท

จากนั้น Redeploy Production เพื่อให้ทั้งหน้าเว็บและ Rich Menu ใช้ LIFF ID ใหม่

## 3. ทดสอบ

1. เพิ่ม LINE Official Account เป็นเพื่อนด้วยบัญชี LINE ทดสอบ
2. เปิด Rich Menu แล้วแตะปุ่มต่าง ๆ
3. ทุกปุ่มต้องเปิด LIFF / เว็บแอปโดยตรง โดยไม่ส่งข้อความเข้าห้องแชท
4. บัญชี LINE คนละบัญชีต้องเห็นข้อมูลของตัวเอง ไม่เห็นรายการของกันและกัน
5. ทดสอบตั้งเตือนและเพิ่มโน้ตจากบัญชีทดสอบอีกบัญชี

## หมายเหตุ

- Rich Menu จะถูกซิงก์อัตโนมัติระหว่าง Production build หลังตั้งค่า LINE_CHANNEL_ACCESS_TOKEN และ NEXT_PUBLIC_LIFF_ID ครบ
- หากยังไม่ตั้ง LIFF ID ระบบจะใช้ URL /app ตรง ๆ ซึ่งเปิดหน้าเว็บได้ แต่ผู้ใช้ใหม่จะยังไม่มี session สำหรับข้อมูลส่วนตัว จึงต้องตั้ง LIFF ID ก่อนเปิดให้คนอื่นใช้งานจริง
- Rich Menu แบบ URI เปิดเว็บแอปโดยตรง ส่วนปุ่มตั้งเตือนจะส่งพารามิเตอร์ add=1 เพื่อเปิดหน้าสร้างเตือนในแอป

export default function HomePage() {
  return (
    <main className="wrap">
      <section className="hero">
        <div className="mark" aria-hidden="true">
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
            <path d="M24 40c0-10 6-16 14-18-2 8-8 14-14 18Z" fill="#F3ECDF" />
            <path d="M24 40c0-12-8-20-18-22 3 10 10 18 18 22Z" fill="#D7E7D4" />
            <path d="M24 40V16" stroke="#F3ECDF" strokeWidth="3" strokeLinecap="round" />
            <circle cx="24" cy="14" r="3" fill="#F6C7A1" />
          </svg>
        </div>
        <div>
          <p className="eyebrow">LINE assistant</p>
          <h1>ตุ๋ยดุ้ย</h1>
          <p className="lead">
            ผู้ช่วยส่วนตัวที่คุยภาษาไทย เป็นกันเอง จำเรื่องสำคัญ เตือนตามเวลาไทย และอ่านรูปกับไฟล์ให้คุณ ครอบครัว และเพื่อน
          </p>
          <div className="status">
            <span className="dot" />
            พร้อมใช้งาน
          </div>
        </div>
      </section>

      <section className="grid">
        <article className="card">
          <h2>คุยและจำไว้</h2>
          <p>พูดได้ตามธรรมชาติ ตุ๋ยดุ้ยเก็บความจำระยะยาวแยกจากบทสนทนาล่าสุด แล้วค้นหาเป็นภาษาไทยได้</p>
        </article>
        <article className="card">
          <h2>เตือนไม่ให้พลาด</h2>
          <p>เข้าใจบ่ายสาม สองทุ่ม พรุ่งนี้เช้า ศุกร์หน้า และทุกวันที่ 25 มีปุ่มเรียบร้อยกับเลื่อน 1 ชม. และโหมดด่วน</p>
        </article>
        <article className="card">
          <h2>โน้ต รูป และไฟล์</h2>
          <p>ส่งรูปหรือ PDF มาในแชทได้ ระบบอ่านข้อความก่อนสรุป แล้วค้นกลับทีหลัง ไฟล์จะอยู่ใน Blob เมื่อตั้งค่าแล้ว</p>
        </article>
        <article className="card">
          <h2>ข้อมูลเป็นของคุณ</h2>
          <p>ลบทีละรายการได้ หรือพิมพ์ลบข้อมูลทั้งหมดแล้วยืนยันอีกรอบ ข้อมูลผู้ใช้คนอื่นไม่ปนกัน</p>
        </article>
      </section>

      <section className="examples">
        <h2>ลองพูดกับตุ๋ยดุ้ยแบบนี้</h2>
        <ul>
          <li>เตือนฉันพรุ่งนี้เช้าไปหาหมอ</li>
          <li>ทุกวันที่ 25 จ่ายค่าบัตร</li>
          <li>จำไว้ว่า ฉันแพ้กุ้ง</li>
          <li>จดไว้ว่า สูตรส้มตำของแม่</li>
        </ul>
      </section>

      <footer>
        สถานะของบริการดูได้ที่ /api/health · เวลาทั้งหมดเป็น Asia/Bangkok · <a href="/app">เปิดแอป</a>
      </footer>
    </main>
  );
}

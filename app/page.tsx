export default function HomePage() {
  return (
    <main className="home">
      <section className="home-hero">
        <div className="home-brand">
          <div className="home-mark" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 48 48" fill="none">
              <path d="M24 40c0-10 6-16 14-18-2 8-8 14-14 18Z" fill="#E0F2FE" />
              <path d="M24 40c0-12-8-20-18-22 3 10 10 18 18 22Z" fill="#FFFFFF" />
              <path d="M24 40V16" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
              <circle cx="24" cy="14" r="3.2" fill="#FDE68A" />
            </svg>
          </div>
          <div>
            <p className="home-kicker">ผู้ช่วยส่วนตัวใน LINE</p>
            <h1>ตุ๋ยดุ้ย</h1>
          </div>
        </div>
        <p className="home-lead">
          เตือนความจำตามเวลาไทย เก็บคลังโน้ต รูป และเอกสาร แล้วค้นข้อมูลสดให้ เมื่อคุณเปิดจากเมนูใน LINE หรือบนเบราว์เซอร์
        </p>
        <div className="home-status">
          <span className="home-dot" />
          พร้อมใช้งาน
        </div>
        <div className="home-actions">
          <a className="home-cta" href="/app">เปิดแอปตุ๋ยดุ้ย</a>
          <nav className="home-links" aria-label="ทางลัดเข้าแอป">
            <a href="/app?tab=today">วันนี้</a>
            <a href="/app?tab=vault">คลัง</a>
            <a href="/app?tab=settings">ตั้งค่า</a>
          </nav>
        </div>
      </section>

      <section className="home-highlights" aria-label="สิ่งที่ตุ๋ยดุ้ยทำให้">
        <article className="home-card">
          <div className="home-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9" />
              <path d="M10 21a2 2 0 0 0 4 0" />
            </svg>
          </div>
          <h2>เตือนความจำอัจฉริยะ</h2>
          <p>เข้าใจบ่ายสาม สองทุ่ม พรุ่งนี้เช้า ศุกร์หน้า และทุกวันที่ 25 มีโหมดด่วน ปุ่มเรียบร้อย และเลื่อน 1 ชม.</p>
        </article>
        <article className="home-card">
          <div className="home-icon is-green" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h16v12H4z" />
              <path d="M8 7V5h8v2" />
              <path d="M8 12h8M8 16h5" />
            </svg>
          </div>
          <h2>คลังความจำ & รูป/เอกสาร</h2>
          <p>จำเรื่องสำคัญ จดโน้ต และเก็บรูปกับไฟล์ แล้วค้นกลับเป็นภาษาไทยได้ ข้อมูลของแต่ละคนไม่ปนกัน</p>
        </article>
        <article className="home-card">
          <div className="home-icon is-amber" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </div>
          <h2>ค้นหาเว็บเรียลไทม์</h2>
          <p>ถามข่าว ราคา หรือเรื่องที่ต้องรู้ตอนนี้ ตุ๋ยดุ้ยค้นข้อมูลสดให้เมื่อเปิดใช้ในหน้าตั้งค่า</p>
        </article>
      </section>

      <section className="home-examples">
        <h2>ลองพูดกับตุ๋ยดุ้ยแบบนี้</h2>
        <ul>
          <li>เตือนฉันพรุ่งนี้เช้าไปหาหมอ</li>
          <li>ทุกวันที่ 25 จ่ายค่าบัตร</li>
          <li>จำไว้ว่า ฉันแพ้กุ้ง</li>
          <li>จดไว้ว่า สูตรส้มตำของแม่</li>
        </ul>
      </section>

      <footer className="home-foot">
        <span>เวลาทั้งหมดเป็น Asia/Bangkok</span>
        <a href="/api/health">สถานะระบบ</a>
      </footer>
    </main>
  );
}

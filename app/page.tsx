import { Mascot, Sparkle, StickerCalendar, StickerGear, StickerPhoto, StickerSearch } from "./components/stickers";

const features = [
  {
    href: "/app?tab=today",
    tone: "sky",
    title: "ตั้งเตือน",
    body: "เข้าใจบ่ายสาม สองทุ่ม พรุ่งนี้เช้า ศุกร์หน้า และทุกวันที่ 25 มีโหมดด่วน ปุ่มเรียบร้อย และเลื่อน 1 ชม.",
    icon: <StickerCalendar size={52} />,
  },
  {
    href: "/app?tab=settings",
    tone: "sun",
    title: "ค้นหาเน็ตเรียลไทม์",
    body: "ถามข่าว ราคา อากาศ หรือเรื่องที่ต้องรู้ตอนนี้ ตุ๋ยดุ้ยค้นข้อมูลสดให้เมื่อเปิดใช้ในหน้าตั้งค่า",
    icon: <StickerSearch size={52} />,
  },
  {
    href: "/app?tab=vault",
    tone: "lime",
    title: "คลังโน้ตและไฟล์",
    body: "จำเรื่องสำคัญ จดโน้ต และเก็บรูปกับไฟล์ แล้วค้นกลับเป็นภาษาไทยได้ ข้อมูลของแต่ละคนไม่ปนกัน",
    icon: <StickerPhoto size={52} />,
  },
  {
    href: "/app?tab=settings",
    tone: "orange",
    title: "ตั้งค่าโหมด AI",
    body: "เลือกโหมดอัตโนมัติ เร็ว หรือคิดลึก และเปิดหรือปิดการค้นเน็ตได้จากหน้าตั้งค่า",
    icon: <StickerGear size={52} />,
  },
];

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function HomePage() {
  return (
    <main className="home">
      <div className="home-top">
        <section className="home-hero">
          <div className="home-clouds" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="home-hero-art">
            <Sparkle className="home-spark home-spark-a" size={22} />
            <Sparkle className="home-spark home-spark-b" size={14} color="#FFFFFF" />
            <Mascot size={188} cheer />
          </div>
          <div className="home-hero-copy">
            <p className="home-kicker">ผู้ช่วยส่วนตัวใน LINE</p>
            <div className="home-title-row">
              <h1>ตุ๋ยดุ้ย</h1>
              <p className="home-yell">ช่วยได้</p>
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
                <a className="is-sky" href="/app?tab=today">วันนี้</a>
                <a className="is-lime" href="/app?tab=vault">โน้ต/ไฟล์</a>
                <a className="is-orange" href="/app?tab=settings">ตั้งค่า</a>
              </nav>
            </div>
          </div>
        </section>

        <a className="home-search" href="/app?tab=settings">
          <div className="home-search-copy">
            <h2>ค้นหาเน็ตเรียลไทม์</h2>
            <p>ข่าว · ราคา · อากาศ · ค้นหาข้อมูลสด</p>
          </div>
          <div className="home-search-art" aria-hidden="true">
            <StickerSearch size={112} />
            <Sparkle className="home-spark home-spark-c" size={16} color="#FF8A00" />
          </div>
          <svg className="home-skyline" viewBox="0 0 320 70" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 46h18V30h14v16h10V18h22v28h12V34h16v12h14V22h20v24h16V38h18v8h12V26h22v20h14V40h18v6h16V28h20v18h22V46H0Z" fill="#FFFFFF" />
            <path d="M0 52h320v18H0Z" fill="#7ED92B" />
            <circle cx="28" cy="58" r="8" fill="#4BB518" />
            <circle cx="46" cy="60" r="10" fill="#68CC2A" />
            <circle cx="250" cy="58" r="9" fill="#4BB518" />
            <circle cx="270" cy="61" r="11" fill="#68CC2A" />
          </svg>
        </a>
      </div>

      <section className="home-highlights" aria-label="สิ่งที่ตุ๋ยดุ้ยทำให้">
        {features.map((feature) => (
          <a key={feature.title} className={`home-card is-${feature.tone}`} href={feature.href}>
            <div className="home-icon" aria-hidden="true">{feature.icon}</div>
            <h2>{feature.title}</h2>
            <p>{feature.body}</p>
            <span className="home-more">
              เปิด
              <Chevron />
            </span>
          </a>
        ))}
      </section>

      <section className="home-examples">
        <div className="home-examples-head">
          <Mascot size={48} />
          <h2>ลองพูดกับตุ๋ยดุ้ยแบบนี้</h2>
        </div>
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

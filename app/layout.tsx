import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ตุ๋ยดุ้ย",
  description: "ผู้ช่วยส่วนตัวภาษาไทยใน LINE สำหรับคุณ ครอบครัว และเพื่อน",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}

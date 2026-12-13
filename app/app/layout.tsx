import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "ตุ๋ยดุ้ย",
  description: "หน้าวันนี้ คลังโน้ต และการตั้งค่าของผู้ช่วยตุ๋ยดุ้ย",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#F7FBFF",
};

export default function MiniLayout({ children }: { children: React.ReactNode }) {
  return children;
}

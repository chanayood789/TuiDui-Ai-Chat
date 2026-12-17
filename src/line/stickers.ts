import type { LineStickerMessage } from "@/src/line/types";

const STICKERS = {
  greeting: { packageId: "446", stickerId: "1988" },
  thanks: { packageId: "446", stickerId: "1990" },
  ok: { packageId: "446", stickerId: "1991" },
  laugh: { packageId: "446", stickerId: "1992" },
} satisfies Record<string, Pick<LineStickerMessage, "packageId" | "stickerId">>;

/** Add a sticker to a small share of lightweight social replies, never to task or serious requests. */
export function optionalConversationSticker(
  text: string,
  random: () => number = Math.random,
): LineStickerMessage | null {
  const value = text.trim();
  if (!value || value.length > 120) return null;
  if (/(?:ไม่ต้อง|อย่า|ห้าม)\\s*(?:ส่ง)?สติกเกอร์/u.test(value)) return null;
  if (/(เตือน|ตั้งเตือน|ยกเลิก|เลื่อนเตือน|จำไว้|จดไว้|ลบ|ค้นหา|วิเคราะห์|สรุป|ราคา|ผลบอล|ข่าว|อาการ|เจ็บ|ป่วย|ฉุกเฉิน)/u.test(value)) return null;
  // An explicit request must produce an actual LINE sticker, not merely a promise in text.
  if (/(?:ส่ง|ขอ|เอา)\\s*สติกเกอร์|สติกเกอร์\\s*(?:ให้หน่อย|ให้กู|ให้ฉัน|ให้ผม)/u.test(value)) {
    return { type: "sticker", ...STICKERS.ok };
  }

  let sticker: (typeof STICKERS)[keyof typeof STICKERS] | null = null;
  if (/^(สวัสดี|หวัดดี|ดีจ้า|ดีครับ|hello|hi|เฮ้ย|โย่ว)[\s!！。.]*$/iu.test(value)) sticker = STICKERS.greeting;
  else if (/(ขอบคุณ|ขอบใจ|แต๊ง|thank\s?you)/iu.test(value)) sticker = STICKERS.thanks;
  else if (/^(โอเค|ok|okay|เออ|ได้เลย|จัดไป|รับทราบ|เรียบร้อย)[\s!！。.]*$/iu.test(value)) sticker = STICKERS.ok;
  else if (/(555|ฮ่า+|ห้า+|ขำ|ตลก|lol)/iu.test(value)) sticker = STICKERS.laugh;
  else return null;

  const roll = random();
  if (!Number.isFinite(roll) || roll >= 0.2) return null;
  return { type: "sticker", ...sticker };
}


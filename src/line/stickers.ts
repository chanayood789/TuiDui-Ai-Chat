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
  if (/(เตือน|ตั้งเตือน|ยกเลิก|เลื่อนเตือน|จำไว้|จดไว้|ลบ|ค้นหา|วิเคราะห์|สรุป|ราคา|ผลบอล|ข่าว|อาการ|เจ็บ|ป่วย|ฉุกเฉิน)/u.test(value)) return null;

  let sticker: (typeof STICKERS)[keyof typeof STICKERS] | null = null;
  if (/^(สวัสดี|หวัดดี|ดีจ้า|ดีครับ|hello|hi|เฮ้ย|โย่ว)[\s!！。.]*$/iu.test(value)) sticker = STICKERS.greeting;
  else if (/(ขอบคุณ|ขอบใจ|แต๊ง|thank\s?you)/iu.test(value)) sticker = STICKERS.thanks;
  else if (/^(โอเค|ok|okay|เออ|ได้เลย|จัดไป|รับทราบ|เรียบร้อย)[\s!！。.]*$/iu.test(value)) sticker = STICKERS.ok;
  else if (/(555|ฮ่า+|ห้า+|ขำ|ตลก|lol)/iu.test(value)) sticker = STICKERS.laugh;
  else return null;

  if (!Number.isFinite(random()) || randomValue(random) >= 0.2) return null;
  return { type: "sticker", ...sticker };
}

function randomValue(random: () => number): number {
  // Keep the injected random source to one call for predictable tests and production behavior.
  return random();
}

import type { LineStickerMessage } from "@/src/line/types";

const STICKERS = {
  greeting: { packageId: "446", stickerId: "1988" },
  thanks: { packageId: "446", stickerId: "1990" },
  ok: { packageId: "446", stickerId: "1991" },
  laugh: { packageId: "446", stickerId: "1992" },
} satisfies Record<string, Pick<LineStickerMessage, "packageId" | "stickerId">>;

const STICKER_VARIANTS = [STICKERS.ok, STICKERS.laugh, STICKERS.thanks, STICKERS.greeting] as const;

/** Resolve an explicit request for multiple stickers, including contextual follow-ups. */
export function requestedConversationStickers(text: string, context = ""): LineStickerMessage[] | null {
  const value = text.trim();
  if (!value || /(?:ไม่ต้อง|อย่า|ห้าม)\s*(?:ส่ง)?สติกเกอร์/u.test(value)) return null;
  const contextualSticker = /стикเกอร์/u.test(value) || /стикเกอร์/u.test(context);
  const asksForSticker = /(?:ส่ง|ขอ|เอา|ลองส่ง)\\s*(?:สติกเกอร์)?|สติกเกอร์\\s*(?:ให้หน่อย|ให้กู|ให้ฉัน|ให้ผม)/u.test(value);
  const assistantPromisedSticker = /(?:ส่งสติกเกอร์จริง|สติกเกอร์ LINE จริงกลับ|ส่ง.{0,24}สติกเกอร์)/u.test(context);
  const complainsNoSticker = /(?:ไหนวะ|ไหนอะ|ไหนอ่ะ|มีแต่ข้อความ|ยังไม่เห็นสติกเกอร์|ไม่เห็นสติกเกอร์)/u.test(value);
  if (contextualSticker && complainsNoSticker && assistantPromisedSticker) {
    return [{ type: "sticker", ...STICKERS.ok }];
  }
  if (!contextualSticker || !asksForSticker) return null;
  const numberMatch = value.match(/(?:สัก|ซัก|ประมาณ)?\\s*(5|4|3|2|1|ห้า|สี่|สาม|สอง|หนึ่ง)\\s*(?:อัน|ตัว|แบบ)/u);
  if (!numberMatch) return [{ type: "sticker", ...STICKERS.ok }];
  const countByWord: Record<string, number> = { หนึ่ง: 1, สอง: 2, สาม: 3, สี่: 4, ห้า: 5 };
  const requested = Number(numberMatch[1]) || countByWord[numberMatch[1]!] || 1;
  // LINE accepts at most five messages per reply/push.
  const count = Math.min(requested, 5);
  return STICKER_VARIANTS.slice(0, count).map((sticker) => ({ type: "sticker", ...sticker }));
}

/** Add a sticker to a small share of lightweight social replies, never to task or serious requests. */
export function optionalConversationSticker(
  text: string,
  random: () => number = Math.random,
): LineStickerMessage | null {
  const value = text.trim();
  if (!value || value.length > 120) return null;
  if (/(?:ไม่ต้อง|อย่า|ห้าม)\s*(?:ส่ง)?สติกเกอร์/u.test(value)) return null;
  if (/(เตือน|ตั้งเตือน|ยกเลิก|เลื่อนเตือน|จำไว้|จดไว้|ลบ|ค้นหา|วิเคราะห์|สรุป|ราคา|ผลบอล|ข่าว|อาการ|เจ็บ|ป่วย|ฉุกเฉิน)/u.test(value)) return null;
  if (/(?:ส่ง|ขอ|เอา)\s*สติกเกอร์|สติกเกอร์\s*(?:ให้หน่อย|ให้กู|ให้ฉัน|ให้ผม)/u.test(value)) {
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

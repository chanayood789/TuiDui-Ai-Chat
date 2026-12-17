import { describe, expect, it } from "vitest";
import { requestedConversationStickers } from "@/src/line/stickers";

describe("requested LINE sticker sets", () => {
  it("sends three distinct real stickers for a contextual follow-up", () => {
    expect(requestedConversationStickers(
      "ไหนมึงลองส่งให้กูแบบอื่นดิซักสามอันนะ",
      "ผู้ใช้ถามว่ามีอะไรส่งสติกเกอร์ให้บ้าง และผู้ช่วยส่งสติกเกอร์ให้แล้ว",
    )).toEqual([
      { type: "sticker", packageId: "446", stickerId: "1991" },
      { type: "sticker", packageId: "446", stickerId: "1992" },
      { type: "sticker", packageId: "446", stickerId: "1990" },
    ]);
  });

  it("supports Thai and Arabic quantities and keeps one reply within LINE's five-message limit", () => {
    expect(requestedConversationStickers("ส่งสติกเกอร์มา 2 อัน", "คุยเรื่องสติกเกอร์")).toHaveLength(2);
    expect(requestedConversationStickers("ขออีกห้าอัน", "กำลังเลือกสติกเกอร์")).toHaveLength(4);
  });

  it("does not infer sticker requests without sticker context or when explicitly declined", () => {
    expect(requestedConversationStickers("ส่งมา 3 อัน", "คุยเรื่องอื่น")).toBeNull();
    expect(requestedConversationStickers("ไม่ต้องส่งสติกเกอร์", "คุยเรื่องสติกเกอร์")).toBeNull();
  });
});

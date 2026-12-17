import { describe, expect, it, vi } from "vitest";
import { optionalConversationSticker } from "@/src/line/stickers";

describe("optional LINE conversation stickers", () => {
  it("occasionally adds a relevant sticker to lightweight social messages", () => {
    expect(optionalConversationSticker("ขอบคุณมาก", () => 0.1)).toEqual({ type: "sticker", packageId: "446", stickerId: "1990" });
    expect(optionalConversationSticker("โอเค", () => 0.1)).toEqual({ type: "sticker", packageId: "446", stickerId: "1991" });
    expect(optionalConversationSticker("555 ขำมาก", () => 0.1)).toEqual({ type: "sticker", packageId: "446", stickerId: "1992" });
  });

  it("does not send stickers on most turns", () => {
    expect(optionalConversationSticker("ขอบคุณ", () => 0.8)).toBeNull();
  });

  it.each(["ตั้งเตือนพรุ่งนี้", "ค้นหาราคาทอง", "ผลบอลแมนซิตี้ล่าสุด", "ช่วยวิเคราะห์เอกสาร", "มีอาการเจ็บหน้าอก"])("never decorates task or serious messages: %s", (text) => {
    expect(optionalConversationSticker(text, () => 0.1)).toBeNull();
  });

  it("uses one random draw", () => {
    const random = vi.fn(() => 0.1);
    optionalConversationSticker("โอเค", random);
    expect(random).toHaveBeenCalledTimes(1);
  });
});

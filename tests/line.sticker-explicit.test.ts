import { describe, expect, it } from "vitest";
import { optionalConversationSticker } from "@/src/line/stickers";

describe("explicit LINE sticker requests", () => {
  it("returns a real LINE sticker without relying on a random draw", () => {
    expect(optionalConversationSticker("แล้วมีส่งสติกเกอร์ให้กูบ้างได้ไหมล่ะ", () => 0.99)).toEqual({
      type: "sticker",
      packageId: "446",
      stickerId: "1991",
    });
  });

  it("does not send a sticker when the user says not to", () => {
    expect(optionalConversationSticker("ไม่ต้องส่งสติกเกอร์นะ", () => 0)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { handleIncomingSticker } from "@/src/bot/sticker";
import { createTestDeps } from "./helpers";

describe("incoming LINE sticker handling", () => {
  it("uses LINE keywords and prior chat without enabling web search or inventing sources", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    const requests: Array<{ user: string; webSearchEnabled?: boolean; system: string }> = [];
    ctx.deps.ai.chat = async (input) => {
      requests.push(input);
      return "เข้าใจแล้วเว้ย ขอบใจที่ส่งสติกเกอร์มา 😊";
    };

    const messages = await handleIncomingSticker("U1", { keywords: ["ありがとう", "感謝"] }, ctx.deps);

    const request = requests[0];
    expect(request).toBeDefined();
    expect(request?.user).toContain("ありがとう");
    expect(request?.user).toContain("感謝");
    expect(request?.webSearchEnabled).toBe(false);
    expect(request?.system).toContain("ห้ามค้นเว็บ");
    expect(messages).toEqual([{ type: "text", text: "เข้าใจแล้วเว้ย ขอบใจที่ส่งสติกเกอร์มา 😊" }]);
    expect(await ctx.repo.recentMessages("U1", 2)).toHaveLength(2);
  });

  it("does not guess a sticker's meaning when LINE provides no keywords", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    let prompt = "";
    ctx.deps.ai.chat = async (input) => {
      prompt = input.user;
      return "ได้รับสติกเกอร์แล้วครับ 😊";
    };

    await handleIncomingSticker("U1", { keywords: [] }, ctx.deps);

    expect(prompt).toContain("LINE ไม่ได้ให้คำอธิบายความหมาย");
    expect(prompt).toContain("อย่าเดาความหมาย");
  });
});

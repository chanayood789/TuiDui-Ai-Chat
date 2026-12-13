import { describe, expect, it } from "vitest";
import { handleText } from "@/src/bot/handle";
import { detectIntent } from "@/src/bot/intent";
import { bkkDateTime, formatBkkFullThai } from "@/src/time/bangkok";
import { createTestDeps, plain } from "./helpers";

const NOW = bkkDateTime(2026, 12, 13, 2, 41);

describe("deterministic date and time intent", () => {
  it("matches pure clock questions and ignores reminders and topical asks", () => {
    for (const text of ["วันนี้วันที่เท่าไหร่ กี่โมง", "ตอนนี้กี่โมง", "วันนี้วันอะไร", "กี่โมงแล้ว", "วันที่เท่าไหร่", "เวลาตอนนี้"]) {
      expect(detectIntent(text, NOW).type, text).toBe("datetime");
    }
    for (const text of ["เตือนฉันพรุ่งนี้ 9 โมง", "เตือนฉันวันนี้ตอน 5 โมง", "ผลบอลวันนี้", "วันนี้ฝนจะตกไหม"]) {
      expect(detectIntent(text, NOW).type, text).not.toBe("datetime");
    }
    expect(detectIntent("เตือนฉันพรุ่งนี้ 9 โมง", NOW).type).toBe("reminder_create");
  });

  it("answers from deps.now() in the user's tone without calling the model", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    await ctx.repo.updateProfile("U1", { nickname: "แป้ง", tone: "friendly" });
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat() {
        throw new Error("date questions must not call the model");
      },
      async describeImage() {
        return "";
      },
      async summarizeDocument() {
        return "";
      },
    };
    const messages = await handleText("U1", "วันนี้วันที่เท่าไหร่ กี่โมง", ctx.deps);
    const text = plain(messages);
    expect(text).toContain(formatBkkFullThai(NOW));
    expect(text).toContain("แป้ง");
    expect(text).toContain("ครับ");
    expect(text).not.toContain("2024");
  });
});

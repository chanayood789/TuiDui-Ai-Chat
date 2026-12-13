import { describe, expect, it } from "vitest";
import { handleText } from "@/src/bot/handle";
import { PERSONA, REMINDER_HONESTY_RULES, buildSystemPrompt } from "@/src/bot/persona";
import { bkkDateTime, formatBkkFullThai } from "@/src/time/bangkok";
import { createTestDeps, plain } from "./helpers";

const SUNDAY_MORNING = bkkDateTime(2026, 12, 13, 2, 41);

describe("Bangkok date and time", () => {
  it("formats the Buddhist Era year and the exact Asia/Bangkok clock", () => {
    expect(formatBkkFullThai(SUNDAY_MORNING)).toBe("วันอาทิตย์ที่ 13 ธันวาคม 2569 (ค.ศ. 2026) เวลา 02:41 น.");
    expect(formatBkkFullThai(new Date("2026-12-12T19:41:00.000Z"))).toBe(
      "วันอาทิตย์ที่ 13 ธันวาคม 2569 (ค.ศ. 2026) เวลา 02:41 น.",
    );
    expect(2026 + 543).toBe(2569);
  });

  it("puts the current Thailand clock at the top of the system prompt", () => {
    const prompt = buildSystemPrompt({
      memories: [],
      reminders: [],
      notes: [],
      now: SUNDAY_MORNING,
    });
    expect(prompt.startsWith("เวลาปัจจุบัน (เวลาประเทศไทย): วันอาทิตย์ที่ 13 ธันวาคม 2569 (ค.ศ. 2026) เวลา 02:41 น.")).toBe(
      true,
    );
    expect(prompt).toContain(
      "ตอบคำถามเรื่องวัน วันที่ เวลา วันนี้ พรุ่งนี้ เมื่อวาน จากเวลาปัจจุบันด้านบนนี้เท่านั้น ห้ามเดาเองเด็ดขาด",
    );
    expect(prompt).toContain(PERSONA);
    expect(PERSONA).toContain("ตอบตรงประเด็นก่อน");
    expect(PERSONA).toContain("1-2 ย่อหน้า");
    expect(PERSONA).toContain("3-5 ข้อสั้นๆ");
    expect(PERSONA).toContain("อย่าจบแค่ประโยคเดียว");
    expect(PERSONA).toContain("10 ย่อหน้า");
    expect(PERSONA).not.toContain("ตอบสั้น");
    expect(PERSONA).not.toContain("กระชับสั้นที่สุด");
    expect(prompt).not.toContain("ห้ามเขียนส่วนอ้างอิงท้ายคำตอบ");

    const live = buildSystemPrompt({ memories: [], reminders: [], notes: [] });
    expect(live).toContain("เวลาปัจจุบัน (เวลาประเทศไทย):");
    expect(live).toMatch(/\(ค\.ศ\. \d{4}\)/);
  });

  it("passes deps.now() into the chat system prompt", async () => {
    const ctx = createTestDeps(SUNDAY_MORNING);
    let system = "";
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        system = input.system;
        return "ได้ค่ะ";
      },
      async describeImage() {
        return "";
      },
      async summarizeDocument() {
        return "";
      },
    };
    const messages = await handleText("U1", "กินข้าวยัง", ctx.deps);
    expect(system).toContain("เวลาปัจจุบัน (เวลาประเทศไทย): วันอาทิตย์ที่ 13 ธันวาคม 2569 (ค.ศ. 2026) เวลา 02:41 น.");
    expect(plain(messages)).toContain("ได้ครับ");
  });

  it("tells general chat it cannot save reminders or invent a confirmation", () => {
    const prompt = buildSystemPrompt({
      memories: [],
      reminders: [],
      notes: [],
      now: SUNDAY_MORNING,
    });
    expect(prompt).toContain(REMINDER_HONESTY_RULES);
    expect(prompt.indexOf("เวลาปัจจุบัน")).toBeLessThan(prompt.indexOf(REMINDER_HONESTY_RULES));
    expect(prompt.lastIndexOf("เตือนที่ยังเปิดอยู่")).toBeGreaterThan(prompt.indexOf(REMINDER_HONESTY_RULES) + REMINDER_HONESTY_RULES.length);
    for (const phrase of [
      "ตั้งเตือนให้แล้ว",
      "ตั้งเตือนให้เรียบร้อยแล้ว",
      "บันทึกเตือนเรียบร้อยแล้ว",
      "จดโน้ตให้แล้ว",
      "ลบเตือนให้แล้ว",
      "เตือน <เรื่อง> <เวลา>",
      "ไม่เห็นเตือน",
      "ทำไมไม่เตือน",
      "มีเตือนอะไรบ้าง",
      "/app",
      'แท็บ "วันนี้"',
      "snooze",
      "ฐานข้อมูล",
    ]) {
      expect(REMINDER_HONESTY_RULES, phrase).toContain(phrase);
    }
  });
});

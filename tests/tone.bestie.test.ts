import { describe, expect, it } from "vitest";
import { handleText } from "@/src/bot/handle";
import { detectIntent } from "@/src/bot/intent";
import { BESTIE_TONE_RULES, REMINDER_HONESTY_RULES, STORAGE_AND_DATE_RULES, buildSystemPrompt, enforceMaleVoice, toneLabel } from "@/src/bot/persona";
import { coerceTalkTone, parseTalkTone } from "@/src/db/types";
import { saveSettings } from "@/src/mini/service";
import { createTestDeps, plain } from "./helpers";

const NOW = new Date("2026-12-13T02:41:00.000Z");

describe("bestie tone", () => {
  it("keeps friendly as the default and accepts bestie without dropping honesty or citations", () => {
    expect(parseTalkTone("bestie")).toBe("bestie");
    expect(parseTalkTone("close")).toBe("close");
    expect(parseTalkTone("friendly")).toBe("friendly");
    expect(parseTalkTone("rude")).toBeNull();
    expect(coerceTalkTone("legacy")).toBe("friendly");
    expect(toneLabel("bestie")).toBe("สนิทที่สุด (มึง-กู)");
    expect(toneLabel("friendly")).toBe("สุภาพเป็นกันเอง");

    const friendly = buildSystemPrompt({ memories: [], reminders: [], notes: [], now: NOW });
    expect(friendly).toContain("สไตล์การคุย: ผู้ชาย สุภาพเป็นกันเอง ใช้ครับ/นะครับ");
    expect(friendly).toContain("ห้ามใช้ \"ค่ะ\" \"คะ\" \"นะคะ\"");
    expect(friendly).not.toContain(BESTIE_TONE_RULES);
    expect(friendly).toContain("ห้ามใช้คำว่า มึง/กู");
    expect(friendly).toContain("ยึดการตั้งค่านี้เหนือประวัติแชทเสมอ");
    expect(friendly).toContain('แทนตัวเองว่า "ตุ๋ยดุ้ย" เท่านั้น');
    expect(friendly).toContain("ให้ใช้คำตอบกระชับ 1-2 ประโยค");
    expect(friendly).toContain(REMINDER_HONESTY_RULES);
    expect(friendly).toContain(STORAGE_AND_DATE_RULES);
    expect(friendly).toContain("อย่าพูดวันในสัปดาห์ วันที่ หรือเวลาปัจจุบันเองโดยไม่จำเป็น");
    expect(friendly).toContain("ให้ดำเนินการผ่านขั้นตอนจัดเก็บของระบบทันที");

    const close = buildSystemPrompt({ memories: [], reminders: [], notes: [], tone: "close", now: NOW });
    expect(close).toContain("ผู้ชายแบบเพื่อนสนิท");
    expect(close).not.toContain(BESTIE_TONE_RULES);

    const bestie = buildSystemPrompt({
      memories: [],
      reminders: [],
      notes: [],
      tone: "bestie",
      nickname: "แป้ง",
      now: NOW,
    });
    expect(bestie).toContain(BESTIE_TONE_RULES);
    expect(bestie).toContain(REMINDER_HONESTY_RULES);
    expect(bestie).toContain(STORAGE_AND_DATE_RULES);
    expect(bestie).toContain("ชื่อเล่นที่ให้เรียกผู้ใช้: แป้ง");
    for (const word of ["ว่ะ", "เว้ย", "มึง", "กู", "เห้ย", "เชี่ย", "โคตร", "เออ", "จัดไป"]) {
      expect(bestie).toContain(word);
    }
    expect(bestie).toContain("ห้ามด่าทอ");
    expect(bestie).toContain("ห้ามคุกคาม");
    expect(bestie).toContain("เนื้อหาอันตราย");
    expect(bestie).toContain("ถูกต้อง");
    expect(bestie).toContain("ละเอียด");
    expect(bestie).toContain("แหล่งอ้างอิง");
    expect(bestie).toContain("ห้ามเพิกเฉยชื่อเล่น");

    const unnamed = buildSystemPrompt({ memories: [], reminders: [], notes: [], tone: "bestie", now: NOW });
    expect(unnamed).toContain("ให้เรียกผู้ใช้ว่ามึง");
  });

  it("normalizes feminine sentence endings to the selected male voice", () => {
    expect(enforceMaleVoice("ได้แล้วค่ะ ต้องการอะไรคะ", "friendly")).toBe("ได้แล้วครับ ต้องการอะไรครับ");
    expect(enforceMaleVoice("ได้รับแล้วนะคะ", "close")).toBe("ได้รับแล้วนะครับ");
    expect(enforceMaleVoice("ได้แล้วค่ะ มึงเอาไงต่อ", "bestie")).toBe("ได้แล้วว่ะ มึงเอาไงต่อ");
    expect(enforceMaleVoice("ชอบกินคะน้า", "friendly")).toBe("ชอบกินคะน้า");
    expect(enforceMaleVoice("อ้าว มึงลืมกูแล้วเหรอ", "friendly")).toBe("อ้าว คุณลืมตุ๋ยดุ้ยแล้วเหรอ");
    expect(enforceMaleVoice("ผมชื่อ ตุ๋ยดุ้ยครับ", "friendly")).toBe("ตุ๋ยดุ้ยชื่อ ตุ๋ยดุ้ยครับ");
    expect(enforceMaleVoice("มึงเอาไงต่อ กูช่วยได้", "friendly", "แป้ง")).toBe("แป้งเอาไงต่อ ตุ๋ยดุ้ยช่วยได้");
    expect(enforceMaleVoice("มึงเอาไงต่อ กูช่วยได้", "close")).toBe("คุณเอาไงต่อ ตุ๋ยดุ้ยช่วยได้");
    expect(enforceMaleVoice("มึงเอาไงต่อ กูช่วยได้", "bestie")).toBe("มึงเอาไงต่อ กูช่วยได้");
  });

  it("switches to bestie from slash commands and natural phrases, then back to polite", async () => {
    const ctx = createTestDeps();
    ctx.deps.ai.chat = async () => {
      throw new Error("tone switch must not call the model");
    };

    const bestiePhrases = ["/mode bestie", "/tone BESTIE", "เปลี่ยนเป็นโหมดมึงกู", "โหมดสนิทที่สุด", "พูดมึงกูได้", "คุยแบบมึงกู"];
    for (const phrase of bestiePhrases) {
      const reply = await handleText("U1", phrase, ctx.deps);
      expect(plain(reply), phrase).toContain("กู");
      expect(plain(reply), phrase).toContain("มึง");
      expect(plain(reply), phrase).not.toContain("ค่ะ");
      expect((await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" })).tone, phrase).toBe("bestie");
    }

    const politePhrases = ["/mode friendly", "/tone polite", "เปลี่ยนเป็นโหมดสุภาพ", "เลิกพูดมึงกู", "โหมดปกติ"];
    for (const phrase of politePhrases) {
      await handleText("U1", "/mode bestie", ctx.deps);
      const reply = await handleText("U1", phrase, ctx.deps);
      expect(plain(reply), phrase).toContain("ครับ");
      expect(plain(reply), phrase).not.toContain("มึง-กู");
      expect((await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" })).tone, phrase).toBe("friendly");
    }

    const close = await handleText("U1", "/mode close", ctx.deps);
    expect(plain(close)).toContain("เพื่อนสนิท");
    expect(plain(close)).not.toContain("กู");
    expect((await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" })).tone).toBe("close");
  });

  it("uses the nickname in the new tone and does not treat a passing mention as a command", async () => {
    const ctx = createTestDeps();
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    await ctx.repo.updateProfile("U1", { nickname: "แป้ง" });
    const reply = await handleText("U1", "โหมดสนิทที่สุด", ctx.deps);
    expect(plain(reply)).toContain("แป้ง");
    expect(plain(reply)).toContain("มึง");
    expect(detectIntent("อยากรู้ว่าโหมดสนิทที่สุดคืออะไร", ctx.deps.now()).type).toBe("chat");
    expect(detectIntent("/mode bestie", ctx.deps.now())).toEqual({ type: "tone_set", tone: "bestie" });
    expect(detectIntent("โหมดปกติ", ctx.deps.now())).toEqual({ type: "tone_set", tone: "friendly" });
    expect(detectIntent("คุยแบบเพื่อนสนิท", ctx.deps.now())).toEqual({ type: "tone_set", tone: "close" });
  });

  it("answers the clock in bestie voice and puts the tone into the chat prompt", async () => {
    const ctx = createTestDeps();
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    await ctx.repo.updateProfile("U1", { nickname: "แป้ง", tone: "bestie" });
    let system = "";
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        system = input.system;
        return "ได้เว้ย";
      },
      async describeImage() {
        throw new Error("clock questions must not describe an image");
      },
      async summarizeDocument() {
        return "";
      },
    };
    const clock = await handleText("U1", "กี่โมงแล้ว", ctx.deps);
    expect(plain(clock)).toContain("เว้ย");
    expect(plain(clock)).toContain("แป้ง");
    expect(plain(clock)).not.toContain("ค่ะ");
    expect(system).toBe("");

    const chat = await handleText("U1", "กินข้าวยัง", ctx.deps);
    expect(plain(chat)).toContain("ได้เว้ย");
    expect(system).toContain(BESTIE_TONE_RULES);
    expect(system).toContain("แป้ง");
    expect(system).toContain(REMINDER_HONESTY_RULES);
  });

  it("saves bestie from the settings API and rejects an unknown tone", async () => {
    const ctx = createTestDeps();
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    const saved = await saveSettings(ctx.repo, "U1", { tone: "bestie", nickname: "แป้ง" });
    expect(saved).toMatchObject({ user: { tone: "bestie", nickname: "แป้ง" } });
    expect(await saveSettings(ctx.repo, "U1", { tone: "rude" })).toEqual({ error: "สไตล์การคุยไม่ถูกต้อง" });
    expect((await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" })).tone).toBe("bestie");
  });
  it("adds explicit conversational understanding rules to every chat prompt", () => {
    const prompt = buildSystemPrompt({ memories: [], reminders: [], notes: [], tone: "bestie", now: NOW });
    for (const phrase of [
      "เป็นส่วนหนึ่งของบทสนทนาต่อเนื่อง",
      "แล้วตัวอื่นล่ะ",
      "ภาษาแชท",
      "รักษาข้อกำหนดเดิม",
      "ถามคำถามสั้นๆ เพียงข้อเดียว",
      "อย่าสร้างรายละเอียดส่วนตัวขึ้นเอง",
    ]) {
      expect(prompt).toContain(phrase);
    }
  });

  it("passes a wider recent conversation window to the model", async () => {
    const ctx = createTestDeps();
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    for (let index = 0; index < 12; index += 1) {
      await ctx.repo.addMessage("U1", index % 2 === 0 ? "user" : "assistant", `turn-${index}`);
    }
    let historyLength = 0;
    let historyLast = "";
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        historyLength = input.history.length;
        historyLast = input.history.at(-1)?.content ?? "";
        return "รับทราบ";
      },
      async describeImage() { return ""; },
      async summarizeDocument() { return ""; },
    };
    await handleText("U1", "แล้วอันนั้นล่ะ", ctx.deps);
    expect(historyLength).toBe(12);
    expect(historyLast).toBe("turn-11");
  });

});

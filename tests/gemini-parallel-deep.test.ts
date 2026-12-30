import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiClient } from "@/src/ai/client";
import { handleText } from "@/src/bot/handle";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import { chatTextMessages } from "@/src/line/messages";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function geminiText(text: string): Response {
  return response({ candidates: [{ content: { parts: [{ text }] } }] });
}

const DEEP_QUESTION = "ช่วยวิเคราะห์สถาปัตยกรรมระบบนี้อย่างละเอียด";
const ORDINARY_CHAT = "กินข้าวยัง";

function twoKeyConfig(extra: Record<string, string> = {}) {
  return loadConfig({
    AI_PROVIDER: "gemini",
    GEMINI_API_KEY: "hydrogen-test-key",
    GEMINI_API_KEY2: "helium-test-key",
    ...extra,
  });
}

function modelOf(url: string): string {
  return decodeURIComponent(String(url).split("/models/")[1]?.split(":")[0] ?? "");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parallel Gemini deep answers only for genuinely deep questions", () => {
  async function run(user: string, aiMode: "auto" | "fast" | "deep") {
    const models: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      models.push(modelOf(String(url)));
      return geminiText(String(url).includes("helium") ? "Helium answer" : "Hydrogen answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "ตอบภาษาไทย", history: [], user, aiMode });
    return { answer, models };
  }

  it("keeps ordinary chat from a deep-mode user on the single-model path", async () => {
    const { answer, models } = await run(ORDINARY_CHAT, "deep");
    expect(models).toHaveLength(1);
    expect(models.some((model) => model.includes("helium"))).toBe(false);
    expect(answer).not.toContain("【Gemini Helium】");
  });

  it("does not send auto-mode complex questions to both models", async () => {
    const { models } = await run(DEEP_QUESTION, "auto");
    expect(models.some((model) => model.includes("helium"))).toBe(false);
  });

  it("runs both models for a deep-mode user asking a deep question", async () => {
    const { answer, models } = await run(DEEP_QUESTION, "deep");
    expect(models).toHaveLength(2);
    expect(models.some((model) => model.includes("helium"))).toBe(true);
    expect(answer).toContain("【Gemini Hydrogen】");
    expect(answer).toContain("【Gemini Helium】");
  });

  it("runs both models for an explicit /pro request", async () => {
    const { answer, models } = await run("/pro กินข้าวยัง", "auto");
    expect(models).toHaveLength(2);
    expect(answer).toContain("【Gemini Helium】");
  });

  it("stays on one model when only one Gemini key is configured", async () => {
    const models: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      models.push(modelOf(String(url)));
      return geminiText("single answer");
    });
    const config = loadConfig({ AI_PROVIDER: "gemini", GEMINI_API_KEY: "only-key" });
    const ai = createAiClient(config, fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: `/pro ${DEEP_QUESTION}`, aiMode: "deep" });
    expect(models.some((model) => model.includes("helium"))).toBe(false);
    expect(answer).toContain("single answer");
  });
});

describe("parallel Gemini deep failure handling", () => {
  it("falls through to the existing Groq/Typhoon fallback when both models fail", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return response({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }, 429);
      }
      if (String(url).includes("api.groq.com")) {
        return response({ choices: [{ message: { content: "ตอบจาก Groq" } }] });
      }
      throw new Error(`Unexpected URL ${String(url)}`);
    });
    const ai = createAiClient(twoKeyConfig({ GROQ_API_KEY: "groq-test-key", TYPHOON_API_KEY: "typhoon-test-key" }), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(answer).toBe("ตอบจาก Groq");
    expect(calls.filter((url) => url.includes("helium"))).toHaveLength(1);
    expect(calls.some((url) => url.includes("api.groq.com"))).toBe(true);
  });

  it("returns only the Hydrogen answer when Helium fails", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("helium")) return response({ error: { message: "unavailable" } }, 503);
      return geminiText("Hydrogen answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(answer).toContain("Hydrogen answer");
    expect(answer).not.toContain("Helium ตอบไม่ได้");
    expect(answer).not.toContain("【Gemini");
  });

  it("returns only the Helium answer when Hydrogen fails", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("helium")) return geminiText("Helium answer");
      return response({ error: { message: "unavailable" } }, 503);
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(answer).toContain("Helium answer");
    expect(answer).not.toContain("Hydrogen ตอบไม่ได้");
    expect(answer).not.toContain("【Gemini");
  });
});

describe("Helium deep timeout", () => {
  it("gives the Helium deep request the same 20 s timeout as Hydrogen", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchImpl = vi.fn(async (url: string) => geminiText(String(url).includes("helium") ? "Helium answer" : "Hydrogen answer"));
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    const timeouts = timeoutSpy.mock.calls.map((call) => call[0]);
    expect(timeouts).toHaveLength(2);
    expect(timeouts).toEqual([20_000, 20_000]);
  });
});

describe("LINE delivery of parallel answers", () => {
  const hydrogen = `【Gemini Hydrogen】\n${"ก".repeat(3000)}`;
  const helium = `【Gemini Helium】\n${"ข".repeat(3000)}`;

  it("keeps a short parallel answer in one message", () => {
    const messages = chatTextMessages("【Gemini Hydrogen】\nหนึ่ง\n\n【Gemini Helium】\nสอง");
    expect(messages).toHaveLength(1);
  });

  it("leaves ordinary long answers on the existing single-message behavior", () => {
    const messages = chatTextMessages("ค".repeat(6000));
    expect(messages).toHaveLength(1);
    expect(messages[0]?.type === "text" && messages[0].text.length).toBe(4900);
  });

  it("splits a long parallel answer so both labeled answers arrive", () => {
    const messages = chatTextMessages(`${hydrogen}\n\n${helium}`);
    expect(messages).toHaveLength(2);
    const texts = messages.map((message) => (message.type === "text" ? message.text : ""));
    expect(texts[0]?.startsWith("【Gemini Hydrogen】")).toBe(true);
    expect(texts[1]?.startsWith("【Gemini Helium】")).toBe(true);
    expect(texts[0]).toContain("ก".repeat(3000));
    expect(texts[1]).toContain("ข".repeat(3000));
  });

  it("never exceeds 5 messages or 4900 characters and keeps both labels", () => {
    const huge = `【Gemini Hydrogen】\n${"ก\n".repeat(9000)}\n【Gemini Helium】\n${"ข".repeat(20000)}`;
    const messages = chatTextMessages(huge);
    expect(messages.length).toBeLessThanOrEqual(5);
    const texts = messages.map((message) => (message.type === "text" ? message.text : ""));
    for (const text of texts) expect(text.length).toBeLessThanOrEqual(4900);
    expect(texts.some((text) => text.startsWith("【Gemini Hydrogen】"))).toBe(true);
    expect(texts.some((text) => text.startsWith("【Gemini Helium】"))).toBe(true);
  });

  it("delivers both long answers through the LINE chat handler", async () => {
    const repo = new MemoryRepository();
    const deps = {
      config: loadConfig({}),
      repo,
      now: () => new Date("2026-12-30T08:00:00Z"),
      ai: {
        enabled: true,
        chat: async () => `${hydrogen}\n\n${helium}`,
      },
    } as unknown as BotDeps;
    const reply = await handleText("U-parallel", DEEP_QUESTION, deps);
    const texts = reply.map((message) => (message.type === "text" ? message.text : ""));
    expect(texts.some((text) => text.includes("ก".repeat(3000)))).toBe(true);
    expect(texts.some((text) => text.includes("ข".repeat(3000)))).toBe(true);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createAiClient } from "@/src/ai/client";
import { loadConfig } from "@/src/config";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("Groq and Typhoon provider failover", () => {
  it("falls from Gemini to Groq and then Typhoon when upstream providers fail", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return response({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }, 429);
      }
      if (String(url).includes("api.groq.com")) return response({ error: { message: "rate limit" } }, 429);
      if (String(url).includes("api.opentyphoon.ai")) {
        return response({ choices: [{ message: { content: "ตอบจาก Typhoon" } }] });
      }
      throw new Error("Unexpected provider URL");
    });
    const config = loadConfig({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "gemini-test-key",
      GROQ_API_KEY: "groq-test-key",
      TYPHOON_API_KEY: "typhoon-test-key",
    });
    const ai = createAiClient(config, fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "ตอบภาษาไทย", history: [], user: "สวัสดี", aiMode: "fast" })).resolves.toBe("ตอบจาก Typhoon");
    expect(calls.some((url) => url.includes("api.groq.com/openai/v1/chat/completions"))).toBe(true);
    expect(calls.some((url) => url.includes("api.opentyphoon.ai/v1/chat/completions"))).toBe(true);
  });

  it("runs Hydrogen and configured Helium independently for deep Gemini chat", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; key: string }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url: String(url), body, key: new Headers(init?.headers).get("x-goog-api-key") ?? "" });
      const model = String(url).includes("gemini-helium-medium") ? "Helium answer" : "Hydrogen answer";
      return response({ candidates: [{ content: { parts: [{ text: model }] } }] });
    });
    const config = loadConfig({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "hydrogen-test-key",
      GEMINI_API_KEY2: "helium-test-key",
      GEMINI_HELIUM_MODEL: "gemini-helium-medium",
    });
    const ai = createAiClient(config, fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "ตอบภาษาไทย",
      history: [],
      user: "ช่วยวิเคราะห์สถาปัตยกรรมระบบนี้อย่างละเอียด",
      aiMode: "deep",
    });
    expect(answer).toContain("【Gemini Hydrogen】");
    expect(answer).toContain("Hydrogen answer");
    expect(answer).toContain("【Gemini Helium】");
    expect(answer).toContain("Helium answer");
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.key).sort()).toEqual(["helium-test-key", "hydrogen-test-key"]);
    for (const call of calls) {
      const generationConfig = call.body.generationConfig as Record<string, unknown>;
      expect(generationConfig.thinkingConfig).toEqual({ thinkingLevel: "XHIGH" });
    }
  });

  it("uses Typhoon when Gemini is not configured", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(String(url)).toContain("api.opentyphoon.ai/v1/chat/completions");
      return response({ choices: [{ message: { content: "Typhoon พร้อมใช้งาน" } }] });
    });
    const config = loadConfig({ AI_PROVIDER: "gemini", TYPHOON_API_KEY: "typhoon-test-key" });
    const ai = createAiClient(config, fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "ทดสอบ", aiMode: "fast" })).resolves.toBe("Typhoon พร้อมใช้งาน");
  });
});
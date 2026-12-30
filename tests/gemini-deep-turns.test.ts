import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEEP_MODEL_MINUTE_COOLDOWN_MS,
  createAiClient,
  geminiRetryDelayMs,
  msUntilGeminiDailyReset,
  resetGeminiKeyCooldowns,
  setGeminiKeyClock,
} from "@/src/ai/client";
import { loadConfig } from "@/src/config";

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function geminiText(text: string): Response {
  return response({ candidates: [{ content: { parts: [{ text }] } }] });
}

function quota(extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): Response {
  return response({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota", ...extra } }, 429, headers);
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

function isHelium(url: string): boolean {
  return String(url).includes("helium");
}

beforeEach(() => {
  resetGeminiKeyCooldowns();
});

afterEach(() => {
  resetGeminiKeyCooldowns();
  vi.restoreAllMocks();
});

describe("deep questions use one model at a time", () => {
  it("answers a deep question with Hydrogen only, as one unlabeled answer", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      return geminiText("Hydrogen answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("gemini-4-hydrogen");
    expect(answer).toContain("Hydrogen answer");
    expect(answer).not.toContain("【Gemini");
  });

  it("calls Helium with the same request when Hydrogen returns 429 and returns one unlabeled answer", async () => {
    const calls: Array<{ url: string; key: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), key: new Headers(init?.headers).get("x-goog-api-key") ?? "", body: String(init?.body) });
      if (!isHelium(String(url))) return quota();
      return geminiText("Helium answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(calls.map((call) => isHelium(call.url))).toEqual([false, true]);
    expect(calls[0]?.key).toBe("hydrogen-test-key");
    expect(calls[1]?.key).toBe("helium-test-key");
    expect(calls[1]?.body).toBe(calls[0]?.body);
    expect(answer).toContain("Helium answer");
    expect(answer).not.toContain("【Gemini");
    expect(answer).not.toContain("Hydrogen answer");
  });

  it("calls Helium when Hydrogen times out or returns another error", async () => {
    for (const failure of ["timeout", 503] as const) {
      resetGeminiKeyCooldowns();
      const urls: string[] = [];
      const fetchImpl = vi.fn(async (url: string) => {
        urls.push(String(url));
        if (!isHelium(String(url))) {
          if (failure === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
          return response({ error: { message: "unavailable" } }, 503);
        }
        return geminiText("Helium answer");
      });
      const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
      const answer = await ai.chat({ system: "sys", history: [], user: "/pro อธิบายสั้นๆ", aiMode: "auto" });
      expect(urls.map(isHelium)).toEqual([false, true]);
      expect(answer).toContain("Helium answer");
    }
  });

  it("uses the single configured key and the existing path when fewer than two keys exist", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      return geminiText("single key answer");
    });
    const ai = createAiClient(loadConfig({ AI_PROVIDER: "gemini", GEMINI_API_KEY: "only-key" }), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.some(isHelium)).toBe(false);
    expect(answer).toContain("single key answer");
  });
});

describe("deep model cooldown", () => {
  it("sends the next deep question straight to Helium while Hydrogen is cooling down", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (!isHelium(String(url))) return quota();
      return geminiText("Helium answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    urls.length = 0;
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls).toHaveLength(1);
    expect(isHelium(urls[0]!)).toBe(true);
    expect(answer).toContain("Helium answer");
  });

  it("returns to Hydrogen after the cooldown expires", async () => {
    let now = Date.parse("2026-12-30T10:00:00Z");
    setGeminiKeyClock(() => now);
    let hydrogenLimited = true;
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (!isHelium(String(url)) && hydrogenLimited) return quota();
      return geminiText(isHelium(String(url)) ? "Helium answer" : "Hydrogen answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    hydrogenLimited = false;
    now += DEEP_MODEL_MINUTE_COOLDOWN_MS - 1000;
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([true]);
    now += 2000;
    urls.length = 0;
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([false]);
    expect(answer).toContain("Hydrogen answer");
  });

  it("honors retryDelay from the quota error", async () => {
    let now = Date.parse("2026-12-30T10:00:00Z");
    setGeminiKeyClock(() => now);
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (!isHelium(String(url))) {
        return quota({ details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "30s" }] });
      }
      return geminiText("Helium answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    // Still inside the 30 s retryDelay: Helium answers directly.
    now += 20_000;
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([true]);
    // Past the 30 s retryDelay (and well before the 3 min default): Hydrogen is tried again.
    now += 11_000;
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([false, true]);
  });

  it("keeps a daily-quota model cooling until the next Pacific midnight", async () => {
    // 10:00 UTC is 02:00 Pacific (standard time), so about 22 hours remain.
    let now = Date.parse("2026-12-30T10:00:00Z");
    setGeminiKeyClock(() => now);
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (!isHelium(String(url))) {
        return quota({
          details: [{
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
          }],
        });
      }
      return geminiText("Helium answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    now += 60 * 60_000;
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([true]);
    now = Date.parse("2026-12-31T08:00:01Z"); // just after midnight Pacific
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([false, true]);
  });

  it("does not cool down a model after a timeout", async () => {
    let timedOut = true;
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (!isHelium(String(url)) && timedOut) throw new DOMException("The operation timed out", "TimeoutError");
      return geminiText(isHelium(String(url)) ? "Helium answer" : "Hydrogen answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    timedOut = false;
    urls.length = 0;
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.map(isHelium)).toEqual([false]);
  });

  it("goes straight to the existing fallback when both deep models are cooling down", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("generativelanguage.googleapis.com")) return quota();
      if (String(url).includes("api.groq.com")) return response({ choices: [{ message: { content: "ตอบจาก Groq" } }] });
      throw new Error(`Unexpected URL ${String(url)}`);
    });
    const ai = createAiClient(twoKeyConfig({ GROQ_API_KEY: "groq-test-key" }), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    urls.length = 0;
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.some(isHelium)).toBe(false);
    expect(answer).toBe("ตอบจาก Groq");
  });

  it("parses retry hints and the daily reset", () => {
    expect(geminiRetryDelayMs("12", "")).toBe(12_000);
    expect(geminiRetryDelayMs(null, '{"retryDelay":"27.5s"}')).toBe(27_500);
    expect(geminiRetryDelayMs(null, "Please retry in 7.2s.")).toBe(7200);
    expect(geminiRetryDelayMs(null, "no hint")).toBeUndefined();
    expect(msUntilGeminiDailyReset(Date.parse("2026-12-30T10:00:00Z"))).toBe(22 * 3600_000);
  });
});

describe("both deep models fail", () => {
  it("continues to the existing Groq fallback", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("generativelanguage.googleapis.com")) return quota();
      if (String(url).includes("api.groq.com")) return response({ choices: [{ message: { content: "ตอบจาก Groq" } }] });
      throw new Error(`Unexpected URL ${String(url)}`);
    });
    const ai = createAiClient(twoKeyConfig({ GROQ_API_KEY: "groq-test-key" }), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "deep" });
    expect(urls.filter(isHelium)).toHaveLength(1);
    expect(answer).toBe("ตอบจาก Groq");
  });
});

describe("non-deep messages are unaffected", () => {
  it("keeps ordinary chat from a deep-mode user on the normal single-model path", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("gemini-4-hydrogen")) return quota();
      return geminiText("normal answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: ORDINARY_CHAT, aiMode: "deep" });
    expect(urls.some(isHelium)).toBe(false);
    expect(answer).toContain("normal answer");
  });

  it("does not use Helium for complex questions in auto mode", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      return geminiText("auto answer");
    });
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await ai.chat({ system: "sys", history: [], user: DEEP_QUESTION, aiMode: "auto" });
    expect(urls).toHaveLength(1);
    expect(urls.some(isHelium)).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createAiClient } from "@/src/ai/client";
import { loadConfig } from "@/src/config";

function geminiConfig(extra: Record<string, string> = {}) {
  return loadConfig({
    AI_PROVIDER: "gemini",
    GEMINI_API_KEY: "gemini-test-key",
    AI_MODEL: "gemini-3.1-flash-lite",
    AI_SMART_MODEL: "gemini-4-hydrogen",
    AI_FALLBACK_MODELS: "gemini-3.5-flash-lite,gemini-2.5-flash-lite,gemini-4-hydrogen",
    AI_MAX_OUTPUT_TOKENS: "700",
    ...extra,
  });
}

function modelOf(url: string): string {
  const match = /models\/([^:]+):generateContent/.exec(url);
  return decodeURIComponent(match?.[1] ?? "");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function ok(text: string, chunks?: Array<{ uri: string; title: string }>): Response {
  return jsonResponse({
    candidates: [
      {
        content: { parts: [{ text }, { text: "hidden", thought: true }] },
        ...(chunks
          ? {
              groundingMetadata: {
                groundingChunks: chunks.map((chunk) => ({ web: { uri: chunk.uri, title: chunk.title } })),
              },
            }
          : {}),
      },
    ],
  });
}

describe("gemini fallback and search", () => {
  it("walks the quota chain and stops on the first success", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const model = modelOf(String(url));
      seen.push(model);
      if (model === "gemini-2.5-flash-lite") return ok("ตอบจากโมเดลสำรอง");
      return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" });
    expect(answer).toBe("ตอบจากโมเดลสำรอง");
    expect(seen).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite"]);
  });

  it("retries 503, 504 and timeouts before changing models", async () => {
    const seen: string[] = [];
    let attempt = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      seen.push(modelOf(String(url)));
      attempt += 1;
      if (attempt === 1) return jsonResponse({ error: { message: "UNAVAILABLE" } }, 503);
      if (attempt === 2) return jsonResponse({ error: { message: "upstream" } }, 504);
      if (attempt === 3) {
        const error = new Error("The operation was aborted due to timeout");
        error.name = "TimeoutError";
        throw error;
      }
      return ok("รอดแล้ว");
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "สวัสดี", aiMode: "fast" })).resolves.toBe("รอดแล้ว");
    expect(seen).toEqual([
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash-lite",
      "gemini-4-hydrogen",
    ]);
  });

  it("falls hydrogen rate limits back through 3.5, 3.1, then 2.5 without the deep badge", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const model = modelOf(String(url));
      seen.push(model);
      if (model === "gemini-2.5-flash-lite") return ok("ใช้โมเดลสำรอง");
      return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "/pro วิเคราะห์สัญญา", aiMode: "fast" });
    expect(seen).toEqual([
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-2.5-flash-lite",
    ]);
    expect(answer).toBe("ใช้โมเดลสำรอง");
    expect(answer).not.toContain("Gemini 4 Hydrogen");
  });

  it("sends a clean hydrogen payload and badges only an explicit /pro success", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(modelOf(String(url))).toBe("gemini-4-hydrogen");
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return ok("วิเคราะห์ให้แล้วค่ะ");
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "/pro วิเคราะห์ให้หน่อย", aiMode: "fast" });
    const config = bodies[0]?.generationConfig as Record<string, unknown>;
    expect(config.maxOutputTokens).toBe(2048);
    expect(config.temperature).toBeUndefined();
    expect(config.thinkingConfig).toBeUndefined();
    expect(bodies[0]?.tools).toBeUndefined();
    expect(answer).toContain("วิเคราะห์ให้แล้วค่ะ");
    expect(answer.trim().endsWith("⚡ Gemini 4 Hydrogen")).toBe(true);
  });

  it("grounds live questions and retries without google_search when the tool is rejected", async () => {
    const groundedFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      expect(body.tools).toEqual([{ google_search: {} }]);
      return ok("ข่าวเช้านี้ค่ะ", [
        { uri: "https://news.example/a", title: "ข่าวหนึ่ง" },
        { uri: "https://news.example/a", title: "ซ้ำ" },
        { uri: "https://news.example/b", title: "ข่าวสอง" },
        { uri: "https://news.example/c", title: "ข่าวสาม" },
        { uri: "https://news.example/d", title: "เกิน" },
      ]);
    });
    const groundedAi = createAiClient(geminiConfig(), groundedFetch as typeof fetch);
    const grounded = await groundedAi.chat({
      system: "sys",
      history: [],
      user: "ข่าววันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(grounded).toContain("แหล่งอ้างอิง:");
    expect(grounded).toContain("https://news.example/a");
    expect(grounded).toContain("https://news.example/c");
    expect(grounded).not.toContain("news.example/d");

    const tools: unknown[] = [];
    const rejected = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      tools.push(body.tools ?? null);
      if (body.tools) return jsonResponse({ error: { message: "Unknown field google_search" } }, 400);
      return ok("ตอบโดยไม่ค้นเน็ต");
    });
    const recovered = createAiClient(geminiConfig(), rejected as typeof fetch);
    const answer = await recovered.chat({
      system: "sys",
      history: [],
      user: "ราคาทองวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(tools[0]).toEqual([{ google_search: {} }]);
    expect(tools[1]).toBeNull();
    expect(answer).toBe("ตอบโดยไม่ค้นเน็ต");

    const skipped = createAiClient(geminiConfig(), vi.fn(async () => ok("ไม่ค้น")) as typeof fetch);
    const plain = await skipped.chat({
      system: "sys",
      history: [],
      user: "ข่าววันนี้",
      aiMode: "fast",
      webSearchEnabled: false,
    });
    expect(plain).toBe("ไม่ค้น");
  });

  it("uses OpenRouter only after every Gemini model is exhausted", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("openrouter.ai")) {
        return jsonResponse({ choices: [{ message: { content: "จาก openrouter" } }] });
      }
      return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const ai = createAiClient(geminiConfig({ OPENROUTER_API_KEY: "router-secret" }), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "สวัสดี", aiMode: "fast" });
    expect(answer).toBe("จาก openrouter");
    expect(urls.filter((url) => url.includes("generativelanguage.googleapis.com"))).toHaveLength(4);
    expect(urls.at(-1)).toContain("openrouter.ai");
    const logs = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logs).toContain("openrouter");
    expect(logs).not.toContain("router-secret");
    expect(logs).not.toContain("gemini-test-key");
    info.mockRestore();
  });
});

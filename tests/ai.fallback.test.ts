import { describe, expect, it, vi } from "vitest";
import { LIVE_SEARCH_UNAVAILABLE, createAiClient } from "@/src/ai/client";
import { loadConfig } from "@/src/config";

function geminiConfig(extra: Record<string, string> = {}) {
  return loadConfig({
    AI_PROVIDER: "gemini",
    GEMINI_API_KEY: "gemini-test-key",
    AI_MODEL: "gemini-3.1-flash-lite",
    AI_SMART_MODEL: "gemini-4-hydrogen",
    AI_FALLBACK_MODELS: "gemini-3.5-flash-lite,gemini-2.5-flash,gemini-4-hydrogen",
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
      if (model === "gemini-2.5-flash") return ok("ตอบจากโมเดลสำรอง");
      return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" });
    expect(answer).toBe("ตอบจากโมเดลสำรอง");
    expect(seen).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash"]);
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
      "gemini-2.5-flash",
      "gemini-4-hydrogen",
    ]);
  });

  it("falls hydrogen rate limits back through 3.5, 3.1, then 2.5 without the deep badge", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const model = modelOf(String(url));
      seen.push(model);
      if (model === "gemini-2.5-flash") return ok("ใช้โมเดลสำรอง");
      return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "/pro วิเคราะห์สัญญา", aiMode: "fast" });
    expect(seen).toEqual([
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-2.5-flash",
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

  it("grounds live questions and does not invent an answer when the tool is rejected", async () => {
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

    const calls: Array<{ model: string; tools: unknown }> = [];
    const rejected = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com") || href.includes("bing.com")) return new Response("down", { status: 503 });
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      calls.push({ model: modelOf(href), tools: body.tools ?? null });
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
    expect(calls.filter((call) => call.tools).map((call) => call.model)).toEqual([
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-4-hydrogen",
    ]);
    expect(calls.some((call) => call.tools === null)).toBe(false);
    expect(answer).toBe(LIVE_SEARCH_UNAVAILABLE);
    expect(answer).not.toBe("ตอบโดยไม่ค้นเน็ต");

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

  it("falls through to the next model when the first model returns 404", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const model = modelOf(String(url));
      seen.push(model);
      if (model === "gemini-3.1-flash-lite") {
        return jsonResponse({ error: { status: "NOT_FOUND", message: "models/gemini-3.1-flash-lite is not found" } }, 404);
      }
      return ok("ตอบจากโมเดลถัดไป");
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe(
      "ตอบจากโมเดลถัดไป",
    );
    expect(seen).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]);
  });

  it("keeps google_search on the next model after a 404", async () => {
    const calls: Array<{ model: string; search: boolean }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      calls.push({ model, search: Boolean(body.tools) });
      if (model === "gemini-3.1-flash-lite") {
        return jsonResponse({ error: { status: "NOT_FOUND", message: "model not found" } }, 404);
      }
      return ok("ผลบอลวันนี้", [{ uri: "https://scores.example/pl", title: "พรีเมียร์ลีก" }]);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ผลบอลพรีเมียร์ลีกวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(calls).toEqual([
      { model: "gemini-3.1-flash-lite", search: true },
      { model: "gemini-3.5-flash-lite", search: true },
    ]);
    expect(answer).toContain("ผลบอลวันนี้");
    expect(answer).toContain("https://scores.example/pl");
  });

  it("does not invent an answer when grounding and RSS both fail", async () => {
    const calls: Array<{ model: string; search: boolean }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com") || href.includes("bing.com")) {
        return new Response("down", { status: 503 });
      }
      const model = modelOf(href);
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      const search = Boolean(body.tools);
      calls.push({ model, search });
      if (!search) return ok("ห้ามแต่งผลบอลจากความจำ");
      if (model === "gemini-3.1-flash-lite") {
        return jsonResponse({ error: { status: "NOT_FOUND", message: "models/gemini-3.1-flash-lite is not found" } }, 404);
      }
      if (model === "gemini-3.5-flash-lite") {
        return jsonResponse({ error: { status: "PERMISSION_DENIED", message: "google_search is not enabled" } }, 403);
      }
      if (model === "gemini-2.5-flash") {
        return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED", message: "grounding quota exceeded" } }, 429);
      }
      return jsonResponse({ error: { message: "Unknown field google_search" } }, 400);
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = createAiClient(geminiConfig({ OPENROUTER_API_KEY: "router-secret" }), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ผลบอลพรีเมียร์ลีกวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(calls).toEqual([
      { model: "gemini-3.1-flash-lite", search: true },
      { model: "gemini-3.5-flash-lite", search: true },
      { model: "gemini-2.5-flash", search: true },
      { model: "gemini-4-hydrogen", search: true },
    ]);
    expect(answer).toBe(LIVE_SEARCH_UNAVAILABLE);
    expect(answer).not.toContain("ห้ามแต่งผลบอล");
    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("openrouter.ai"))).toBe(false);
    const logs = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logs).toContain('"searchSource":"none"');
    info.mockRestore();
    errors.mockRestore();
  });

  it("falls back to Google News RSS when Gemini grounding returns 429", async () => {
    const systems: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com")) {
        expect(href).toContain(encodeURIComponent("ราคาทองวันนี้"));
        expect(href).toContain("hl=th");
        expect(href).toContain("gl=TH");
        expect(href).toContain("ceid=TH:th");
        return new Response(
          `<?xml version="1.0"?><rss><channel><item>
            <title>ทองคำวันนี้ 42,000 บาท</title>
            <link>https://news.example/gold</link>
            <pubDate>Sat, 12 Dec 2026 19:41:00 GMT</pubDate>
            <source url="https://www.thairath.co.th">ไทยรัฐ</source>
            <description>ราคาทองปรับขึ้น</description>
          </item></channel></rss>`,
          { status: 200 },
        );
      }
      if (href.includes("bing.com")) return new Response("unused", { status: 500 });
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
      };
      if (body.tools) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }, 429);
      systems.push(body.systemInstruction?.parts?.[0]?.text ?? "");
      return ok("ราคาทองวันนี้อยู่ที่ 42,000 บาทค่ะ");
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ราคาทองวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(systems).toHaveLength(1);
    expect(systems[0]).toContain("ผลการค้นหาข่าว/ข้อมูลล่าสุด");
    expect(systems[0]).toContain("ทองคำวันนี้ 42,000 บาท");
    expect(systems[0]).toContain("ไทยรัฐ");
    expect(systems[0]).toContain("ห้ามแต่งคะแนน ราคา วันที่");
    expect(answer).toContain("42,000");
    expect(answer).toContain("https://news.example/gold");
    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("news.google.com"))).toBe(true);
    expect(urls.some((url) => url.includes("bing.com"))).toBe(false);
    const logs = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logs).toContain('"searchSource":"gnews"');
    expect(logs).not.toContain('"searchSource":"grounding"');
    info.mockRestore();
    errors.mockRestore();
  });

  it("logs model, status, webSearch and a body snippet without the API key", async () => {
    const secret = "gemini-test-key";
    const tail = "TAIL_MARKER_PAST_SNIPPET";
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      if (model === "gemini-3.1-flash-lite") {
        return jsonResponse(
          {
            error: {
              status: "NOT_FOUND",
              message: `${secret} NOT_FOUND models/gemini-3.1-flash-lite ${"y".repeat(500)}${tail}`,
            },
          },
          404,
        );
      }
      return ok("ตอบได้");
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    await expect(
      ai.chat({ system: "sys", history: [], user: "ผลบอลพรีเมียร์ลีกวันนี้", aiMode: "fast", webSearchEnabled: true }),
    ).resolves.toContain("ตอบได้");
    const logged = errors.mock.calls.map((call) => String(call[0])).join("\n");
    const parsed = errors.mock.calls
      .map((call) => JSON.parse(String(call[0])) as { model?: string; status?: number; webSearch?: boolean; body?: string })
      .find((row) => row.model === "gemini-3.1-flash-lite");
    expect(parsed?.model).toBe("gemini-3.1-flash-lite");
    expect(parsed?.status).toBe(404);
    expect(parsed?.webSearch).toBe(true);
    expect(parsed?.body).toContain("NOT_FOUND");
    expect(parsed?.body?.length).toBeLessThanOrEqual(300);
    expect(parsed?.body).not.toContain(tail);
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain("x-goog-api-key");
    errors.mockRestore();
  });
});

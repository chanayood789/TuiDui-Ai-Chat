import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_SEARCH_UNAVAILABLE, createAiClient, resetGeminiKeyCooldowns, setGeminiKeyClock } from "@/src/ai/client";
import { GEMINI_KEY_COOLDOWN_MS } from "@/src/ai/routing";
import { SEARCH_REPLY_RULES } from "@/src/ai/web-search";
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

function apiKeyOf(init?: RequestInit): string {
  return new Headers(init?.headers).get("x-goog-api-key") ?? "";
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
                groundingSupports: chunks.map((_, index) => ({ groundingChunkIndices: [index] })),
              },
            }
          : {}),
      },
    ],
  });
}

describe("gemini fallback and search", () => {
  beforeEach(() => {
    resetGeminiKeyCooldowns();
  });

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
    expect(config.thinkingConfig).toEqual({ thinkingLevel: "XHIGH" });
    expect(bodies[0]?.tools).toBeUndefined();
    expect(answer).toContain("วิเคราะห์ให้แล้วค่ะ");
    expect(answer.trim().endsWith("⚡ Gemini 4 Hydrogen")).toBe(true);
  });

  it("grounds live questions and does not invent an answer when the tool is rejected", async () => {
    const groundedFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
        generationConfig?: { maxOutputTokens?: number };
      };
      expect(body.tools).toEqual([{ google_search: {} }]);
      expect(body.systemInstruction?.parts?.[0]?.text).toContain(SEARCH_REPLY_RULES);
      expect(body.systemInstruction?.parts?.[0]?.text?.startsWith("sys\n")).toBe(true);
      expect(body.generationConfig?.maxOutputTokens).toBe(1024);
      return ok("ข่าวเช้านี้ค่ะ", [
        { uri: "https://thairath.example/a", title: "ข่าวหนึ่ง" },
        { uri: "https://thairath.example/a", title: "ซ้ำ" },
        { uri: "https://thairath.example/later", title: "ข่าวไทยรัฐอีกชิ้น" },
        { uri: "https://sanook.example/b", title: "ข่าวสอง" },
        { uri: "https://matichon.example/c", title: "ข่าวสาม" },
        { uri: "https://khaosod.example/d", title: "เกิน" },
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
    expect(grounded).toContain("https://thairath.example/a");
    expect(grounded).toContain("https://sanook.example/b");
    expect(grounded).not.toContain("thairath.example/later");
    expect(grounded).not.toContain("matichon.example");
    expect(grounded).not.toContain("khaosod.example");
    expect(grounded.match(/^\d+\. /gm)).toHaveLength(2);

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
      const systemText = body.systemInstruction?.parts?.[0]?.text ?? "";
      if (systemText.includes("คุณคือผู้ตรวจสอบหลักฐาน")) {
        return ok(JSON.stringify({
          verdict: "supported",
          approvedSourceUrls: ["https://news.example/gold"],
          unsupportedClaims: [],
        }));
      }
      systems.push(systemText);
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
    expect(systems[0]).toContain(SEARCH_REPLY_RULES);
    expect(systems[0]).not.toContain("แหล่งอ้างอิง:");
    expect(systems[0]).not.toContain("ไม่เกิน 3");
    expect(answer).toContain("42,000");
    expect(answer).toContain("https://news.example/gold");
    expect(answer.match(/^\d+\. /gm)).toHaveLength(1);
    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("news.google.com"))).toBe(true);
    expect(urls.some((url) => url.includes("bing.com"))).toBe(false);
    const logs = info.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logs).toContain('"searchSource":"gnews"');
    expect(logs).not.toContain('"searchSource":"grounding"');
    info.mockRestore();
    errors.mockRestore();
  });

  it("drops the model's own citation list and keeps two rss sources", async () => {
    const items = [
      ["ไทยรัฐ", "https://www.thairath.co.th", "https://news.google.com/rss/articles/ONE"],
      ["Sanook", "https://www.sanook.com", "https://news.google.com/rss/articles/TWO"],
      ["มติชน", "https://www.matichon.co.th", "https://news.google.com/rss/articles/THREE"],
      ["ข่าวสด", "https://www.khaosod.co.th", "https://news.google.com/rss/articles/FOUR"],
      ["The Standard", "https://thestandard.co", "https://news.google.com/rss/articles/FIVE"],
    ];
    const rss = `<?xml version="1.0"?><rss><channel>${items
      .map(
        ([source, sourceUrl, link], index) => `<item>
          <title>ข่าว ${index}</title>
          <link>${link}</link>
          <pubDate>Sat, 12 Dec 2026 19:41:00 GMT</pubDate>
          <source url="${sourceUrl}">${source}</source>
        </item>`,
      )
      .join("")}</channel></rss>`;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com")) return new Response(rss, { status: 200 });
      if (href.includes("bing.com")) return new Response("unused", { status: 500 });
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
      };
      if (body.tools) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      if (body.systemInstruction?.parts?.[0]?.text?.includes("คุณคือผู้ตรวจสอบหลักฐาน")) {
        return ok(JSON.stringify({
          verdict: "supported",
          approvedSourceUrls: [
            "https://news.google.com/rss/articles/ONE",
            "https://news.google.com/rss/articles/TWO",
          ],
          unsupportedClaims: [],
        }));
      }
      return ok(
        [
          "สวัสดีค่ะคุณเทอร์โบ สำหรับงาน Tomorrowland Thailand 2026 จัดขึ้นที่ Wisdom Valley จ.ชลบุรีค่ะ",
          "มีกำหนดช่วงปลายปี รายละเอียดวันและไฮไลต์อยู่ในข่าวที่ค้นได้ค่ะ",
          "",
          "อ้างอิง: 6. Facebook (NationPhoto) https://www.facebook.com/NationPhoto/posts/123",
        ].join("\n"),
      );
    });
    const logs = silenceLogs();
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "คอนเสิร์ต ทูมอโรว์แลนด์ที่ประเทศไทยจัดที่ไหน",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(answer).toContain("Wisdom Valley");
    expect(answer).toContain("ช่วงปลายปี");
    expect(answer).not.toContain("facebook.com");
    expect(answer).not.toContain("NationPhoto");
    expect(answer).toContain("แหล่งอ้างอิง:\n1. ไทยรัฐ\nhttps://news.google.com/rss/articles/ONE");
    expect(answer).toContain("2. Sanook\nhttps://news.google.com/rss/articles/TWO");
    expect(answer).not.toContain("THREE");
    expect(answer).not.toContain("FOUR");
    expect(answer).not.toContain("FIVE");
    expect(answer.match(/^\d+\. /gm)).toHaveLength(2);
    logs.restore();
  });

  it("keeps a url the user asked for when the turn is not a web search", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
        generationConfig?: { maxOutputTokens?: number };
      };
      expect(body.tools).toBeUndefined();
      expect(body.systemInstruction?.parts?.[0]?.text).toBe("sys");
      expect(body.generationConfig?.maxOutputTokens).toBe(1024);
      return ok("ได้ลิงก์ตามที่ขอค่ะ\n\nอ้างอิง: https://example.com/wanted");
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ส่งลิงก์ตัวอย่างให้หน่อย",
      aiMode: "fast",
    });
    expect(answer).toBe("ได้ลิงก์ตามที่ขอค่ะ\n\nอ้างอิง: https://example.com/wanted");
  });

  it("gives a deep fallback model the higher token cap and leaves image calls at the configured cap", async () => {
    const chatTokens: number[] = [];
    const chatFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      const body = JSON.parse(String(init?.body)) as { generationConfig?: { maxOutputTokens?: number } };
      chatTokens.push(body.generationConfig?.maxOutputTokens ?? 0);
      if (model === "gemini-4-hydrogen") return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      return ok("วิเคราะห์ยาวขึ้นได้ค่ะ");
    });
    const chatAi = createAiClient(geminiConfig(), chatFetch as typeof fetch);
    await expect(
      chatAi.chat({ system: "sys", history: [], user: "/pro วิเคราะห์สัญญา", aiMode: "fast" }),
    ).resolves.toContain("วิเคราะห์ยาวขึ้นได้ค่ะ");
    expect(chatTokens[0]).toBe(2048);
    expect(chatTokens[1]).toBe(2048);

    const imageFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { generationConfig?: { maxOutputTokens?: number } };
      expect(body.generationConfig?.maxOutputTokens).toBe(700);
      return ok("รูปใบเสร็จค่ะ");
    });
    const imageAi = createAiClient(geminiConfig(), imageFetch as typeof fetch);
    await expect(
      imageAi.describeImage({ mimeType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }),
    ).resolves.toBe("รูปใบเสร็จค่ะ");
  });

  it("grounds image place and brand identification and attaches verified sources", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
        contents?: Array<{ parts?: Array<{ text?: string; inlineData?: { mimeType?: string } }> }>;
      };
      expect(body.tools).toEqual([{ google_search: {} }]);
      expect(body.systemInstruction?.parts?.[0]?.text).toContain("ตรวจสอบด้วย Google Search");
      expect(body.contents?.[0]?.parts?.some((part) => part.inlineData?.mimeType === "image/jpeg")).toBe(true);
      expect(body.contents?.[0]?.parts?.[0]?.text).toContain("ห้ามเดาประเทศ");
      return ok("ยังยืนยันประเทศจากภาพไม่ได้", [
        { uri: "https://brand.example/locations", title: "Official store locator" },
      ]);
    });
    const ai = createAiClient(geminiConfig(), fetchImpl as typeof fetch);
    const answer = await ai.describeImage({
      mimeType: "image/jpeg",
      bytes: new Uint8Array([1, 2, 3]),
      prompt: "ตรวจสอบว่าร้านในภาพอยู่ประเทศอะไร",
      webSearch: true,
    });
    expect(answer).toContain("ยังยืนยันประเทศจากภาพไม่ได้");
    expect(answer).toContain("แหล่งอ้างอิง:");
    expect(answer).toContain("https://brand.example/locations");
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
      return ok("ตอบได้", [{ uri: "https://www.premierleague.com/news", title: "Premier League" }]);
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
    expect(parsed).toMatchObject({ keyIndex: 1 });
    errors.mockRestore();
  });
});

const KEY_1 = "gk-slot1-9f3a";
const KEY_2 = "gk-slot2-9f3a";

function twoKeyConfig(extra: Record<string, string> = {}) {
  return geminiConfig({ GEMINI_API_KEY: KEY_1, GEMINI_API_KEY_2: KEY_2, ...extra });
}

function geminiCalls(fetchImpl: { mock: { calls: unknown[][] } }) {
  return fetchImpl.mock.calls
    .filter((call) => String(call[0]).includes("generativelanguage.googleapis.com"))
    .map((call) => {
      const init = call[1] as RequestInit | undefined;
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      return { model: modelOf(String(call[0])), key: apiKeyOf(init), search: Boolean(body.tools) };
    });
}

function silenceLogs() {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  return {
    info,
    errors,
    text() {
      return [...info.mock.calls, ...errors.mock.calls].map((call) => String(call[0])).join("\n");
    },
    restore() {
      info.mockRestore();
      errors.mockRestore();
    },
  };
}

describe("gemini multi-key failover", () => {
  beforeEach(() => {
    resetGeminiKeyCooldowns();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fails over to key 2 on the same model when key 1 returns 429", async () => {
    const seen: Array<{ model: string; key: string }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      const key = apiKeyOf(init);
      seen.push({ model, key });
      if (key === KEY_1) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED", message: KEY_1 } }, 429);
      return ok("ตอบจากคีย์สอง");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe("ตอบจากคีย์สอง");
    expect(seen).toEqual([
      { model: "gemini-3.1-flash-lite", key: KEY_1 },
      { model: "gemini-3.1-flash-lite", key: KEY_2 },
    ]);
    logs.restore();
  });

  it("fails over to key 2 on 401 and 403 without cooling the rejected key", async () => {
    for (const status of [401, 403]) {
      resetGeminiKeyCooldowns();
      const rounds: string[][] = [];
      let round: string[] = [];
      const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
        const key = apiKeyOf(init);
        round.push(key);
        if (key === KEY_1) return jsonResponse({ error: { status: "PERMISSION_DENIED", message: "denied" } }, status);
        return ok(`รอดจาก ${status}`);
      });
      const logs = silenceLogs();
      const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
      const ask = () => ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" });
      round = [];
      await expect(ask()).resolves.toBe(`รอดจาก ${status}`);
      rounds.push([...round]);
      round = [];
      await expect(ask()).resolves.toBe(`รอดจาก ${status}`);
      rounds.push([...round]);
      expect(rounds[0]).toEqual([KEY_1, KEY_2]);
      expect(rounds[1]?.[0]).toBe(KEY_1);
      logs.restore();
    }
  });

  it("skips a recently exhausted key, then tries it again after the cooldown", async () => {
    let now = 1_000_000;
    setGeminiKeyClock(() => now);
    const rounds: string[][] = [[], [], []];
    let round = 0;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const key = apiKeyOf(init);
      rounds[round]!.push(key);
      if (round < 2 && key === KEY_1) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      return ok("พร้อมแล้ว");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const ask = () => ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" });
    await ask();
    round = 1;
    now += GEMINI_KEY_COOLDOWN_MS - 1;
    await ask();
    round = 2;
    now += 1;
    await ask();
    expect(rounds[0]).toEqual([KEY_1, KEY_2]);
    expect(rounds[1]).toEqual([KEY_2]);
    expect(rounds[2]).toEqual([KEY_1]);
    logs.restore();
  });

  it("still tries every key in order when all of them are in cooldown", async () => {
    const probe: string[] = [];
    let phase: "burn" | "probe" = "burn";
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const key = apiKeyOf(init);
      if (phase === "burn") return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      probe.push(`${modelOf(String(url))}:${key}`);
      if (key === KEY_1) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      return ok("ยังลองทุกคีย์");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const ask = () => ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" });
    await expect(ask()).rejects.toThrow(/upstream 429/);
    phase = "probe";
    await expect(ask()).resolves.toBe("ยังลองทุกคีย์");
    expect(probe.slice(0, 2)).toEqual([
      `gemini-3.1-flash-lite:${KEY_1}`,
      `gemini-3.1-flash-lite:${KEY_2}`,
    ]);
    logs.restore();
  });

  it("does not retry a just-exhausted key on the next model while another key is healthy", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      const key = apiKeyOf(init);
      if (model === "gemini-3.1-flash-lite" && key === KEY_1) {
        return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      }
      if (model === "gemini-3.1-flash-lite") return jsonResponse({ error: { status: "NOT_FOUND" } }, 404);
      if (key === KEY_1) return ok("ไม่ควรกลับมาคีย์หนึ่ง");
      return ok("จากคีย์สอง");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe("จากคีย์สอง");
    expect(geminiCalls(fetchImpl)).toEqual([
      { model: "gemini-3.1-flash-lite", key: KEY_1, search: false },
      { model: "gemini-3.1-flash-lite", key: KEY_2, search: false },
      { model: "gemini-3.5-flash-lite", key: KEY_2, search: false },
    ]);
    logs.restore();
  });

  it("moves to the next model on 404 or 503 without spending another key", async () => {
    for (const status of [404, 503]) {
      resetGeminiKeyCooldowns();
      const fetchImpl = vi.fn(async (url: string) => {
        if (modelOf(String(url)) === "gemini-3.1-flash-lite") {
          return jsonResponse({ error: { message: "unavailable" } }, status);
        }
        return ok(`รอด ${status}`);
      });
      const logs = silenceLogs();
      const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
      await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe(`รอด ${status}`);
      expect(geminiCalls(fetchImpl).map((call) => call.key)).toEqual([KEY_1, KEY_1]);
      logs.restore();
    }
  });

  it("stops on a non-auth 400 instead of rotating keys", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: "malformed contents" } }, 400));
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).rejects.toThrow(/upstream 400/);
    // The non-hydrogen payload retries once without thinkingConfig, still on key 1.
    expect(geminiCalls(fetchImpl).map((call) => call.key)).toEqual([KEY_1, KEY_1]);
    logs.restore();
  });

  it("keeps google_search on the same key when the tool is rejected", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const model = modelOf(String(url));
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      if (body.tools && model === "gemini-3.1-flash-lite") {
        return jsonResponse({ error: { message: "Unknown field google_search" } }, 400);
      }
      if (body.tools) return ok("ผลบอลวันนี้", [{ uri: "https://scores.example/x", title: "บอล" }]);
      return ok("ไม่ควรตัดการค้น");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ผลบอลวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(answer).toContain("ผลบอลวันนี้");
    expect(geminiCalls(fetchImpl)).toEqual([
      { model: "gemini-3.1-flash-lite", key: KEY_1, search: true },
      { model: "gemini-3.5-flash-lite", key: KEY_1, search: true },
    ]);
    logs.restore();
  });

  it("does not request a duplicated key twice", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (apiKeyOf(init) === "dup-key") return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      return ok("คีย์ที่ไม่ซ้ำ");
    });
    const logs = silenceLogs();
    const ai = createAiClient(
      geminiConfig({
        GEMINI_API_KEYS: " dup-key, dup-key ",
        GEMINI_API_KEY: "dup-key",
        GEMINI_API_KEY_2: "other-key",
      }),
      fetchImpl as typeof fetch,
    );
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe("คีย์ที่ไม่ซ้ำ");
    expect(geminiCalls(fetchImpl).map((call) => call.key)).toEqual(["dup-key", "other-key"]);
    logs.restore();
  });

  it("logs only the 1-based key slot and never the key or its prefix", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const key = apiKeyOf(init);
      if (key === KEY_1) {
        return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED", message: `quota for ${key}` } }, 429);
      }
      return ok("ตอบแล้ว");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    await expect(ai.chat({ system: "sys", history: [], user: "กินข้าวยัง", aiMode: "fast" })).resolves.toBe("ตอบแล้ว");
    const text = logs.text();
    expect(text).toContain('"keyIndex":1');
    expect(text).toContain('"keyIndex":2');
    expect(text).not.toContain(KEY_1);
    expect(text).not.toContain(KEY_2);
    expect(text).not.toContain("gk-slot");
    expect(text).not.toContain("9f3a");
    expect(text).not.toContain("x-goog-api-key");
    const upstream = logs.errors.mock.calls.map((call) => JSON.parse(String(call[0])) as { keyIndex?: number; body?: string });
    expect(upstream[0]?.keyIndex).toBe(1);
    expect(upstream[0]?.body).not.toContain(KEY_1);
    const success = logs.info.mock.calls.map((call) => JSON.parse(String(call[0])) as { keyIndex?: number });
    expect(success[0]?.keyIndex).toBe(2);
    logs.restore();
  });

  it("tries the next key for google_search before falling back to RSS", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com") || href.includes("bing.com")) return new Response("unused", { status: 500 });
      const key = apiKeyOf(init);
      const body = JSON.parse(String(init?.body)) as { tools?: unknown };
      if (key === KEY_1) return jsonResponse({ error: { status: "RESOURCE_EXHAUSTED" } }, 429);
      expect(body.tools).toEqual([{ google_search: {} }]);
      return ok("ข่าวจากคีย์สอง", [{ uri: "https://news.example/live", title: "ข่าว" }]);
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({ system: "sys", history: [], user: "ข่าววันนี้", aiMode: "fast", webSearchEnabled: true });
    expect(answer).toContain("ข่าวจากคีย์สอง");
    expect(answer).toContain("https://news.example/live");
    expect(fetchImpl.mock.calls.some((call) => String(call[0]).includes("news.google.com"))).toBe(false);
    expect(geminiCalls(fetchImpl).map((call) => call.key)).toEqual([KEY_1, KEY_2]);
    logs.restore();
  });

  it("keeps the RSS live search fallback when grounding returns 429 on every key and model", async () => {
    const systems: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("news.google.com")) {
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
      const systemText = body.systemInstruction?.parts?.[0]?.text ?? "";
      if (systemText.includes("คุณคือผู้ตรวจสอบหลักฐาน")) {
        return ok(JSON.stringify({
          verdict: "supported",
          approvedSourceUrls: ["https://news.example/gold"],
          unsupportedClaims: [],
        }));
      }
      systems.push(systemText);
      return ok("ราคาทองวันนี้อยู่ที่ 42,000 บาทค่ะ");
    });
    const logs = silenceLogs();
    const ai = createAiClient(twoKeyConfig(), fetchImpl as typeof fetch);
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "ราคาทองวันนี้",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    const grounding = geminiCalls(fetchImpl).filter((call) => call.search);
    expect(grounding).toHaveLength(8);
    expect(grounding.filter((call) => call.model === "gemini-3.1-flash-lite").map((call) => call.key)).toEqual([KEY_1, KEY_2]);
    expect(systems).toHaveLength(1);
    expect(systems[0]).toContain("ทองคำวันนี้ 42,000 บาท");
    expect(answer).toContain("42,000");
    expect(answer).toContain("https://news.example/gold");
    expect(logs.text()).toContain('"searchSource":"gnews"');
    expect(logs.text()).not.toContain(KEY_1);
    expect(logs.text()).not.toContain(KEY_2);
    logs.restore();
  });

  it("uses a numbered key alone, and the legacy string when the list is omitted", async () => {
    const numbered = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(apiKeyOf(init)).toBe("only-two");
      return ok("จากช่องสอง");
    });
    const numberedAi = createAiClient(
      geminiConfig({ GEMINI_API_KEY: " ", GEMINI_API_KEY_2: "only-two" }),
      numbered as typeof fetch,
    );
    expect(numberedAi.enabled).toBe(true);
    await expect(numberedAi.chat({ system: "sys", history: [], user: "สวัสดี", aiMode: "fast" })).resolves.toBe("จากช่องสอง");

    const legacyConfig = geminiConfig({ GEMINI_API_KEY: "legacy-only" });
    const legacy = createAiClient(
      { ...legacyConfig, geminiApiKeys: undefined as unknown as string[] },
      vi.fn(async (_url: string, init?: RequestInit) => {
        expect(apiKeyOf(init)).toBe("legacy-only");
        return ok("จากคีย์เดิม");
      }) as typeof fetch,
    );
    await expect(legacy.chat({ system: "sys", history: [], user: "สวัสดี", aiMode: "fast" })).resolves.toBe("จากคีย์เดิม");

    const disabled = createAiClient(geminiConfig({ GEMINI_API_KEY: "  ", GEMINI_API_KEYS: " , \n " }));
    expect(disabled.enabled).toBe(false);
    await expect(disabled.chat({ system: "sys", history: [], user: "สวัสดี" })).rejects.toThrow(/not configured/);
  });
  it("cross-checks the latest result for a named football team with Tavily and Exa", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      seen.push(href);
      if (href.includes("api.tavily.com/search")) {
        return jsonResponse({
          results: [{
            title: "Manchester City official match report",
            url: "https://www.mancity.com/news/mens/man-city-chelsea-report",
            content: "Premier League, 12 December 2026: Manchester City drew 3-3 with Chelsea.",
            published_date: "2026-12-12",
          }],
        });
      }
      if (href.includes("api.exa.ai/search")) {
        return jsonResponse({
          results: [{
            title: "Premier League match report",
            url: "https://www.premierleague.com/en/news/man-city-chelsea",
            highlights: ["12 December 2026: Manchester City 3-3 Chelsea, full time."],
            publishedDate: "2026-12-12",
          }],
        });
      }
      const body = JSON.parse(String(init?.body)) as {
        tools?: unknown;
        systemInstruction?: { parts?: Array<{ text?: string }> };
      };
      expect(body.tools).toBeUndefined();
      const systemText = body.systemInstruction?.parts?.[0]?.text ?? "";
      if (systemText.includes("คุณคือผู้ตรวจสอบหลักฐาน")) {
        return ok(JSON.stringify({
          verdict: "supported",
          approvedSourceUrls: [
            "https://www.mancity.com/news/mens/man-city-chelsea-report",
            "https://www.premierleague.com/en/news/man-city-chelsea",
          ],
          unsupportedClaims: [],
        }));
      }
      expect(systemText).toContain("อย่างน้อย 2 แหล่ง");
      expect(systemText).toContain("12 December 2026");
      return ok("แมนเชสเตอร์ ซิตี้เสมอเชลซี 3-3 ในพรีเมียร์ลีก วันที่ 12 ธันวาคม 2026");
    });
    const ai = createAiClient(
      geminiConfig({ TAVILY_API_KEY: "tavily-test-key", EXA_API_KEY: "exa-test-key" }),
      fetchImpl as typeof fetch,
    );
    const answer = await ai.chat({
      system: "sys",
      history: [],
      user: "แมนซิตี้แข่งล่าสุดผลเท่าไหร่",
      aiMode: "fast",
      webSearchEnabled: true,
    });
    expect(answer).toContain("3-3");
    expect(answer).toContain("https://www.mancity.com/news/mens/man-city-chelsea-report");
    expect(answer).toContain("https://www.premierleague.com/en/news/man-city-chelsea");
    expect(seen.some((url) => url.includes("api.tavily.com/search"))).toBe(true);
    expect(seen.some((url) => url.includes("api.exa.ai/search"))).toBe(true);
  });

});

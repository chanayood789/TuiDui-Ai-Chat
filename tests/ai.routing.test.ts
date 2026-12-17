import { describe, expect, it } from "vitest";
import {
  extractGroundingSources,
  geminiKeyAttemptOrder,
  isComplexQuery,
  isKeyFailoverFailure,
  isQuotaExhausted,
  isRetryableFailure,
  modelFallbackChain,
  outputTokenCap,
  routeChat,
  selectTopSources,
  stripTrailingCitationBlock,
  wantsWebSearch,
  withCitations,
} from "@/src/ai/routing";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_FAST_MODEL, DEFAULT_SMART_MODEL, loadConfig } from "@/src/config";

const fast = DEFAULT_FAST_MODEL;
const smart = DEFAULT_SMART_MODEL;

describe("model routing", () => {
  it("uses the December 2026 defaults", () => {
    const config = loadConfig({});
    expect(config.aiModel).toBe("gemini-3.1-flash-lite");
    expect(config.aiSmartModel).toBe("gemini-4-hydrogen");
    expect(DEFAULT_FALLBACK_MODELS).toEqual(["gemini-3.5-flash-lite", "gemini-4-hydrogen"]);
    expect(config.aiFallbackModels).toEqual(DEFAULT_FALLBACK_MODELS);
  });

  it("keeps casual auto chat on the fast model", () => {
    const decision = routeChat({ text: "กินข้าวหรือยัง", aiMode: "auto", fastModel: fast, smartModel: smart });
    expect(decision.model).toBe(fast);
    expect(decision.reason).toBe("auto-casual");
    expect(decision.explicit).toBeNull();
  });

  it("escalates analytical auto chat to gemini-4-hydrogen", () => {
    for (const text of [
      "ช่วยวิเคราะห์สัญญานี้ให้หน่อย",
      "เปรียบเทียบข้อดีข้อเสียของการออมกับลงทุน",
      "ช่วยคำนวณดอกเบี้ยบ้าน 3 ล้าน ผ่อน 30 ปี",
      "ช่วยดีบักโค้ด typescript นี้ให้ที",
      "วางแผนกลยุทธ์เปิดร้านกาแฟ",
    ]) {
      const decision = routeChat({ text, aiMode: "auto", fastModel: fast, smartModel: smart });
      expect(decision.model, text).toBe(smart);
      expect(decision.reason).toBe("auto-complex");
    }
    expect(isComplexQuery("สวัสดีค่ะ")).toBe(false);
  });

  it("lets /pro, /deep, /hydrogen and คิดลึก: override a fast preference", () => {
    for (const text of ["/pro วิเคราะห์สัญญา", "/deep ช่วยคิด", "/hydrogen ละเอียดหน่อย", "คิดลึก: เปรียบเทียบให้หน่อย"]) {
      const decision = routeChat({ text, aiMode: "fast", fastModel: fast, smartModel: smart });
      expect(decision.model, text).toBe(smart);
      expect(decision.explicit).toBe("pro");
      expect(decision.cleanedText.length).toBeGreaterThan(0);
      expect(decision.cleanedText.startsWith("/")).toBe(false);
    }
  });

  it("does not escalate keywords when the user prefers fast", () => {
    const decision = routeChat({
      text: "ช่วยวิเคราะห์สัญญานี้",
      aiMode: "fast",
      fastModel: fast,
      smartModel: smart,
    });
    expect(decision.model).toBe(fast);
    expect(decision.reason).toBe("preference-fast");
  });

  it("forces the fast model with /fast even in deep mode", () => {
    const decision = routeChat({ text: "/fast วันนี้อากาศดีไหม", aiMode: "deep", fastModel: fast, smartModel: smart });
    expect(decision.model).toBe(fast);
    expect(decision.explicit).toBe("fast");
    expect(decision.cleanedText).toBe("วันนี้อากาศดีไหม");
  });

  it("builds a deduped quota fallback chain and a hydrogen chain", () => {
    expect(
      modelFallbackChain({
        selected: fast,
        fastModel: fast,
        smartModel: smart,
        fallbackModels: DEFAULT_FALLBACK_MODELS,
      }),
    ).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-4-hydrogen"]);

    expect(
      modelFallbackChain({
        selected: smart,
        fastModel: fast,
        smartModel: smart,
        fallbackModels: DEFAULT_FALLBACK_MODELS,
      }),
    ).toEqual(["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]);
  });

  it("detects live search prompts and cites at most two unique sources", () => {
    expect(wantsWebSearch("ข่าววันนี้")).toBe(true);
    expect(wantsWebSearch("ราคาทอง")).toBe(true);
    expect(wantsWebSearch("อากาศวันนี้")).toBe(true);
    expect(wantsWebSearch("ผลบอล")).toBe(true);
    expect(wantsWebSearch("อัตราแลกเปลี่ยน")).toBe(true);
    expect(wantsWebSearch("/search เปิดกี่โมง")).toBe(true);
    expect(wantsWebSearch("เช็กเน็ตราคาหุ้น")).toBe(true);
    expect(wantsWebSearch("ปี 2026 มีอะไร")).toBe(true);
    expect(wantsWebSearch("กินข้าวหรือยัง")).toBe(false);
    expect(wantsWebSearch("มึงชื่ออะไรวะ")).toBe(false);
    expect(wantsWebSearch("คุณชื่ออะไร")).toBe(false);
    expect(wantsWebSearch("ตุ๋ยดุ้ยเป็นใคร")).toBe(false);

    const sources = extractGroundingSources({
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://news.example/a", title: "ข่าวเช้า" } },
              { web: { uri: "https://news.example/a", title: "ซ้ำ" } },
              { web: { uri: "https://gold.example/b", title: "ราคาทอง" } },
              { web: { uri: "https://wx.example/c", title: "อากาศ" } },
              { web: { uri: "https://extra.example/d", title: "เกิน" } },
            ],
            groundingSupports: [
              { groundingChunkIndices: [0] },
              { groundingChunkIndices: [2] },
            ],
          },
        },
      ],
    });
    expect(sources.map((source) => source.url)).toEqual(["https://news.example/a", "https://gold.example/b"]);
    expect(extractGroundingSources({
      candidates: [{
        groundingMetadata: {
          groundingChunks: [{ web: { uri: "https://unreferenced.example/a", title: "ไม่ถูกอ้างในคำตอบ" } }],
        },
      }],
    })).toEqual([]);
    const cited = withCitations("สรุปให้แล้วค่ะ", sources);
    expect(cited).toContain("แหล่งอ้างอิง:");
    expect(cited).toContain("ข่าวเช้า");
    expect(cited).toContain("ราคาทอง");
    expect(cited).not.toContain("wx.example");
    expect(cited).not.toContain("extra.example");
    expect(cited.match(/^\d+\. /gm)).toHaveLength(2);
  });

  it("rotates keys on quota and auth failures, and still tries every key when all are cooling", () => {
    expect(isKeyFailoverFailure(429, "")).toBe(true);
    expect(isKeyFailoverFailure(401, "")).toBe(true);
    expect(isKeyFailoverFailure(403, "PERMISSION_DENIED")).toBe(true);
    expect(isKeyFailoverFailure(400, "RESOURCE_EXHAUSTED")).toBe(true);
    expect(isKeyFailoverFailure(500, "UNAUTHENTICATED")).toBe(true);
    expect(isKeyFailoverFailure(404, "NOT_FOUND")).toBe(false);
    expect(isKeyFailoverFailure(503, "UNAVAILABLE")).toBe(false);
    expect(isKeyFailoverFailure(400, "Unknown field google_search")).toBe(false);
    expect(isQuotaExhausted(429, "")).toBe(true);
    expect(isQuotaExhausted(500, "resource_exhausted")).toBe(true);
    expect(isQuotaExhausted(403, "PERMISSION_DENIED")).toBe(false);
    expect(isRetryableFailure(401, "")).toBe(true);
    expect(geminiKeyAttemptOrder(3, () => false)).toEqual([0, 1, 2]);
    expect(geminiKeyAttemptOrder(3, (index) => index === 0)).toEqual([1, 2]);
    expect(geminiKeyAttemptOrder(1, () => true)).toEqual([0]);
    expect(geminiKeyAttemptOrder(3, () => true)).toEqual([0, 1, 2]);
    expect(geminiKeyAttemptOrder(0, () => true)).toEqual([]);
  });
});

describe("visible citations", () => {
  const many = Array.from({ length: 10 }, (_, index) => ({
    title: `สำนัก ${index}`,
    url: `https://outlet-${index}.example/story`,
  }));

  it("renders at most two sources from a long ranked list", () => {
    const cited = withCitations("งานจัดที่ชลบุรีค่ะ", many);
    expect(cited).toBe(
      [
        "งานจัดที่ชลบุรีค่ะ",
        "",
        "แหล่งอ้างอิง:",
        "1. สำนัก 0",
        "https://outlet-0.example/story",
        "2. สำนัก 1",
        "https://outlet-1.example/story",
      ].join("\n"),
    );
    expect(cited).not.toContain("สำนัก 2");
    expect(selectTopSources(many)).toHaveLength(2);
    expect(selectTopSources(many, 10)).toHaveLength(10);
    expect(withCitations("คำตอบ", selectTopSources(many, 10)).match(/^\d+\. /gm)).toHaveLength(2);
  });

  it("drops duplicate urls, titles, and sites, and keeps distinct aggregator stories", () => {
    const picked = selectTopSources([
      { title: "ไทยรัฐ", url: "https://www.thairath.co.th/a?utm_source=rss&utm_medium=feed" },
      { title: "ไทยรัฐ!", url: "https://thairath.co.th/a/" },
      { title: "ไทยรัฐรอบเย็น", url: "https://m.thairath.co.th/b" },
      { title: "Sanook", url: "https://www.sanook.com/news/1" },
      { title: "sanook", url: "https://news.sanook.com/news/2" },
      { title: "กูเกิลเอ", url: "https://news.google.com/rss/articles/AAA" },
      { title: "กูเกิลบี", url: "https://news.google.com/rss/articles/BBB" },
      { title: "ไม่มีลิงก์", url: "not a url" },
      { title: "", url: "https://www.matichon.co.th/p" },
    ]);
    expect(picked.map((source) => source.url)).toEqual([
      "https://www.thairath.co.th/a?utm_source=rss&utm_medium=feed",
      "https://www.sanook.com/news/1",
    ]);
    expect(selectTopSources([
      { title: "เรื่องเอ", url: "https://news.google.com/rss/articles/AAA" },
      { title: "เรื่องบี", url: "https://news.google.com/rss/articles/BBB" },
      { title: "เรื่องซี", url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/CCC" },
    ]).map((source) => source.title)).toEqual(["เรื่องเอ", "เรื่องบี"]);
    expect(selectTopSources([
      { title: "ลิงก์ปลอม", url: "https://trusted.example@evil.example/story" },
      { title: "ลิงก์จริง", url: "https://good.example/story" },
    ])).toEqual([{ title: "ลิงก์จริง", url: "https://good.example/story" }]);
    expect(selectTopSources([])).toEqual([]);
    expect(selectTopSources(many, 0)).toEqual([]);
  });

  it("strips a trailing citation block before appending the system sources", () => {
    const answer = [
      "สวัสดีค่ะคุณเทอร์โบ สำหรับงาน Tomorrowland Thailand 2026 จัดขึ้นที่ Wisdom Valley จ.ชลบุรีค่ะ",
      "",
      "อ้างอิง: 6. Facebook (NationPhoto) https://www.facebook.com/NationPhoto/posts/123",
    ].join("\n");
    const cited = withCitations(answer, [
      { title: "ไทยรัฐ", url: "https://news.google.com/rss/articles/ONE" },
      { title: "Sanook", url: "https://news.google.com/rss/articles/TWO" },
      { title: "มติชน", url: "https://news.google.com/rss/articles/THREE" },
    ]);
    expect(cited.startsWith("สวัสดีค่ะคุณเทอร์โบ")).toBe(true);
    expect(cited).not.toContain("facebook.com");
    expect(cited).not.toContain("NationPhoto");
    expect(cited).not.toContain("THREE");
    expect(cited).toContain("แหล่งอ้างอิง:\n1. ไทยรัฐ\nhttps://news.google.com/rss/articles/ONE");
    expect(cited).toContain("2. Sanook\nhttps://news.google.com/rss/articles/TWO");

    const block = [
      "รายละเอียดวันงานอยู่ด้านบนค่ะ",
      "",
      "แหล่งอ้างอิง:",
      "1. ข่าวยาวมาก",
      "https://news.google.com/rss/articles/OLD1",
      "2. อีกข่าว",
      "https://news.google.com/rss/articles/OLD2",
      "3. ข่าวที่สาม",
      "https://news.google.com/rss/articles/OLD3",
    ].join("\n");
    expect(stripTrailingCitationBlock(block)).toBe("รายละเอียดวันงานอยู่ด้านบนค่ะ");

    const english = "Here is the venue.\n\nSources:\n- https://example.com/a\n- https://example.com/b";
    expect(stripTrailingCitationBlock(english)).toBe("Here is the venue.");
    expect(stripTrailingCitationBlock("สรุปค่ะ\n\n**References:**\n1. Desk\nhttps://example.com/desk")).toBe("สรุปค่ะ");
  });

  it("strips an inline trailing citation and keeps a url that is part of the answer", () => {
    const inline = "จัดที่ Wisdom Valley จ.ชลบุรีค่ะ อ้างอิง: 6. Facebook (NationPhoto) https://www.facebook.com/NationPhoto/posts/9";
    expect(stripTrailingCitationBlock(inline)).toBe("จัดที่ Wisdom Valley จ.ชลบุรีค่ะ");

    const asked = "รายละเอียดอยู่ที่ https://www.wisdomvalley.example/event ค่ะ";
    expect(stripTrailingCitationBlock(asked)).toBe(asked);
    expect(withCitations(asked, [])).toBe(asked);

    const prose = "อ้างอิงจากประกาศของผู้จัด งานนี้จัดที่ชลบุรีค่ะ";
    expect(stripTrailingCitationBlock(prose)).toBe(prose);
    expect(withCitations(`${asked}\n\n${prose}`, [{ title: "ไทยรัฐ", url: "https://www.thairath.co.th/a" }])).toContain(asked);
    expect(withCitations(`${asked}\n\n${prose}`, [{ title: "ไทยรัฐ", url: "https://www.thairath.co.th/a" }])).toContain(prose);
  });

  it("leaves a normal-chat citation untouched when no system sources are appended", () => {
    const answer = "ได้ลิงก์ตามที่ขอค่ะ\n\nอ้างอิง: https://example.com/wanted";
    expect(withCitations(answer, [])).toBe(answer);
    expect(stripTrailingCitationBlock("")).toBe("");
    expect(withCitations("อ้างอิง:\n1. เหลือแต่ลิงก์\nhttps://example.com/only", [
      { title: "ไทยรัฐ", url: "https://www.thairath.co.th/a" },
    ])).toBe("แหล่งอ้างอิง:\n1. ไทยรัฐ\nhttps://www.thairath.co.th/a");
    expect(withCitations("Sources:\nhttps://example.com/only\n\n⚡ Gemini 4 Hydrogen", [
      { title: "สำนัก", url: "https://desk.example/a" },
    ])).toBe("แหล่งอ้างอิง:\n1. สำนัก\nhttps://desk.example/a\n\n⚡ Gemini 4 Hydrogen");
  });

  it("strips a citation that sits above the deep-mode badge", () => {
    const answer = [
      "วิเคราะห์ให้แล้วค่ะ",
      "",
      "Sources: https://example.com/model",
      "",
      "⚡ Gemini 4 Hydrogen",
    ].join("\n");
    const cited = withCitations(answer, [{ title: "สำนัก", url: "https://desk.example/a" }]);
    expect(cited).not.toContain("example.com/model");
    expect(cited).toContain("วิเคราะห์ให้แล้วค่ะ\n\n⚡ Gemini 4 Hydrogen");
    expect(cited.endsWith("https://desk.example/a")).toBe(true);
  });

  it("does not treat a prose line that merely starts with อ้างอิง as a source list", () => {
    const answer = "อ้างอิง:\nงานนี้จัดวันที่ 12 ธันวาคม ที่ชลบุรี มีไฮไลต์หลายโซนให้เดินเล่นทั้งวันนะคะ";
    expect(stripTrailingCitationBlock(answer)).toBe(answer);
    const bullets = "อ้างอิง:\n1. งานนี้จัดวันที่ 12 ธันวาคม ที่ชลบุรี มีไฮไลต์หลายโซนให้เดินเล่นทั้งวันนะคะ";
    expect(stripTrailingCitationBlock(bullets)).toBe(bullets);
    expect(stripTrailingCitationBlock("คำตอบค่ะ\r\n\r\nSources:\r\nhttps://example.com/a")).toBe("คำตอบค่ะ");
    expect(stripTrailingCitationBlock("Source code: https://example.com/repo")).toBe("Source code: https://example.com/repo");
  });
});

describe("chat output tokens", () => {
  it("floors normal chat at 1024 and deep or hydrogen replies at 2048", () => {
    expect(outputTokenCap(fast, 700, smart)).toBe(700);
    expect(outputTokenCap(fast, 700, smart, { chat: true })).toBe(1024);
    expect(outputTokenCap(fast, 1500, smart, { chat: true })).toBe(1500);
    expect(outputTokenCap(fast, 700, smart, { chat: true, deep: true })).toBe(2048);
    expect(outputTokenCap(smart, 700, smart)).toBe(2048);
    expect(outputTokenCap(smart, 700, smart, { chat: true })).toBe(2048);
    expect(outputTokenCap("gemini-4-hydrogen", 3000, smart, { chat: true })).toBe(3000);
    expect(outputTokenCap(fast, 9000, smart, { chat: true, deep: true })).toBe(4096);
  });
});

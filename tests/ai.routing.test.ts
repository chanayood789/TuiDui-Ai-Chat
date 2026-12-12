import { describe, expect, it } from "vitest";
import {
  extractGroundingSources,
  geminiKeyAttemptOrder,
  isComplexQuery,
  isKeyFailoverFailure,
  isQuotaExhausted,
  isRetryableFailure,
  modelFallbackChain,
  routeChat,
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

  it("detects live search prompts and cites the top three unique sources", () => {
    expect(wantsWebSearch("ข่าววันนี้")).toBe(true);
    expect(wantsWebSearch("ราคาทอง")).toBe(true);
    expect(wantsWebSearch("อากาศวันนี้")).toBe(true);
    expect(wantsWebSearch("ผลบอล")).toBe(true);
    expect(wantsWebSearch("อัตราแลกเปลี่ยน")).toBe(true);
    expect(wantsWebSearch("/search เปิดกี่โมง")).toBe(true);
    expect(wantsWebSearch("เช็กเน็ตราคาหุ้น")).toBe(true);
    expect(wantsWebSearch("ปี 2026 มีอะไร")).toBe(true);
    expect(wantsWebSearch("กินข้าวหรือยัง")).toBe(false);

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
          },
        },
      ],
    });
    expect(sources.map((source) => source.url)).toEqual([
      "https://news.example/a",
      "https://gold.example/b",
      "https://wx.example/c",
    ]);
    const cited = withCitations("สรุปให้แล้วค่ะ", sources);
    expect(cited).toContain("แหล่งอ้างอิง:");
    expect(cited).toContain("ข่าวเช้า");
    expect(cited).not.toContain("extra.example");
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

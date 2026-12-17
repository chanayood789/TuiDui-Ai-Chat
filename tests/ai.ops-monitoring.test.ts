import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiClient } from "@/src/ai/client";
import { loadConfig } from "@/src/config";
import { recordOpsEvent } from "@/src/ops/monitor";

vi.mock("@/src/ops/monitor", () => ({
  recordOpsEvent: vi.fn().mockResolvedValue(undefined),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("AI provider operations telemetry", () => {
  it("records Gemini success with model, key slot and latency but no prompt or credentials", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://telemetry-test");
    const fetchImpl = vi.fn(async () => jsonResponse({
      candidates: [{ content: { parts: [{ text: "ตอบแล้ว" }] } }],
    }));
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "gemini-private-test-key",
      AI_MODEL: "gemini-3.1-flash-lite",
    }), fetchImpl as typeof fetch);

    await expect(ai.chat({ system: "private system", history: [], user: "private prompt", aiMode: "fast", webSearchEnabled: false })).resolves.toBe("ตอบแล้ว");

    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "ai:request",
      status: "ok",
      details: expect.objectContaining({
        provider: "gemini",
        model: "gemini-3.1-flash-lite",
        keySlot: 1,
        statusCode: 200,
        latencyMs: expect.any(Number),
      }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("private prompt");
    expect(recorded).not.toContain("private system");
    expect(recorded).not.toContain("gemini-private-test-key");
  });

  it("records OpenAI-compatible provider failures with status and without response body", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://telemetry-test");
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: "sensitive upstream detail" } }, 429));
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "typhoon",
      TYPHOON_API_KEY: "typhoon-private-test-key",
    }), fetchImpl as typeof fetch);

    await expect(ai.chat({ system: "sys", history: [], user: "hello", aiMode: "fast" })).rejects.toThrow();

    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "ai:request",
      status: "degraded",
      details: expect.objectContaining({
        provider: "typhoon",
        statusCode: 429,
        latencyMs: expect.any(Number),
      }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("sensitive upstream detail");
    expect(recorded).not.toContain("typhoon-private-test-key");
  });

  it("does not attempt persistence when no database connection is configured", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      candidates: [{ content: { parts: [{ text: "ตอบแล้ว" }] } }],
    }));
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "gemini-test-key",
      AI_MODEL: "gemini-3.1-flash-lite",
    }), fetchImpl as typeof fetch);

    await ai.chat({ system: "sys", history: [], user: "hello", aiMode: "fast" });
    expect(recordOpsEvent).not.toHaveBeenCalled();
  });
});

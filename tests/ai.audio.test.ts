import { describe, expect, it, vi } from "vitest";
import { createAiClient } from "@/src/ai/client";
import { loadConfig } from "@/src/config";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("AI audio transcription", () => {
  it("transcribes through the configured Gemini provider using inline audio data", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        contents?: Array<{ parts?: Array<{ inlineData?: { mimeType?: string; data?: string }; text?: string }> }>;
      };
      expect(body.contents?.[0]?.parts?.[1]?.inlineData?.mimeType).toBe("audio/m4a");
      expect(body.contents?.[0]?.parts?.[1]?.inlineData?.data).toBe(Buffer.from("voice bytes").toString("base64"));
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "ช่วยเล่าเรื่องตลกสักเรื่อง" }] } }] });
    });
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "gemini-test-key",
      AI_MODEL: "gemini-3.1-flash-lite",
    }), fetchImpl as typeof fetch);

    await expect(ai.transcribeAudio?.({ mimeType: "audio/m4a", bytes: Buffer.from("voice bytes") }))
      .resolves.toBe("ช่วยเล่าเรื่องตลกสักเรื่อง");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("uses the OpenAI transcription endpoint and multipart audio upload", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(String(_url)).toBe("https://api.openai.com/v1/audio/transcriptions");
      const form = init?.body as FormData;
      expect(form.get("model")).toBe("gpt-transcribe");
      const file = form.get("file") as File;
      expect(file.name).toBe("voice.wav");
      expect(file.type).toBe("audio/wav");
      return jsonResponse({ text: "ตั้งเตือนประชุมพรุ่งนี้" });
    });
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "openai",
      OPENAI_API_KEY: "openai-test-key",
    }), fetchImpl as typeof fetch);

    await expect(ai.transcribeAudio?.({ mimeType: "audio/wav", bytes: Buffer.from("voice bytes") }))
      .resolves.toBe("ตั้งเตือนประชุมพรุ่งนี้");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("uses the OpenRouter transcription endpoint with the audio format and Thai language hint", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(String(_url)).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        input_audio: { data: string; format: string };
        language: string;
      };
      expect(body.model).toBe("openai/gpt-transcribe");
      expect(body.input_audio.format).toBe("m4a");
      expect(body.input_audio.data).toBe(Buffer.from("voice bytes").toString("base64"));
      expect(body.language).toBe("th");
      return jsonResponse({ text: "ช่วยตั้งเตือนตอนหกโมงเย็น" });
    });
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "openrouter",
      OPENROUTER_API_KEY: "openrouter-test-key",
    }), fetchImpl as typeof fetch);

    await expect(ai.transcribeAudio?.({ mimeType: "audio/m4a", bytes: Buffer.from("voice bytes") }))
      .resolves.toBe("ช่วยตั้งเตือนตอนหกโมงเย็น");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("rejects an empty transcript instead of sending blank text to chat", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ text: "   " }));
    const ai = createAiClient(loadConfig({
      AI_PROVIDER: "openai",
      OPENAI_API_KEY: "openai-test-key",
    }), fetchImpl as typeof fetch);

    await expect(ai.transcribeAudio?.({ mimeType: "audio/m4a", bytes: Buffer.from("voice bytes") }))
      .rejects.toThrow("Audio transcription returned an empty response");
  });
});

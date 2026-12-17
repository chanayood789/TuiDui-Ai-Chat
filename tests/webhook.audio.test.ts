import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleAudio } from "@/src/bot/handle";
import { handleWebhookRequest } from "@/src/http/webhook";
import type { IncomingEvent } from "@/src/line/types";
import { createTestDeps } from "./helpers";

const SECRET = "channel-secret";
function sign(body: string): string {
  return createHmac("SHA256", SECRET).update(body).digest("base64");
}

describe("LINE audio messages", () => {
  it("downloads, transcribes and passes the transcript into the normal chat flow", async () => {
    const ctx = createTestDeps();
    ctx.line.contents.set("audio-1", { data: Buffer.from("voice bytes"), contentType: "audio/m4a" });
    const transcribeAudio = vi.fn(async ({ mimeType, bytes }: { mimeType: string; bytes: Uint8Array }) => {
      expect(mimeType).toBe("audio/m4a");
      expect(Buffer.from(bytes).toString()).toBe("voice bytes");
      return "ช่วยเล่าเรื่องตลกสักเรื่อง";
    });
    const chat = vi.fn(async ({ user }: { user: string }) => "ตอบกลับ: " + user);
    ctx.deps.ai = {
      ...ctx.deps.ai,
      enabled: true,
      transcribeAudio,
      chat,
    };
    const event: IncomingEvent = {
      type: "message",
      webhookEventId: "evt-audio-1",
      replyToken: "reply-audio",
      timestamp: 1,
      source: { type: "user", userId: "U1" },
      message: { id: "audio-1", type: "audio", duration: 8500, markAsReadToken: "read-audio" },
    };
    const rawBody = JSON.stringify({ events: [event] });
    const result = await handleWebhookRequest({
      rawBody,
      signature: sign(rawBody),
      channelSecret: SECRET,
      deps: ctx.deps,
    });

    expect(result.status).toBe(200);
    expect(transcribeAudio).toHaveBeenCalledOnce();
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ user: "ช่วยเล่าเรื่องตลกสักเรื่อง" }));
    expect(ctx.line.reads).toEqual(["read-audio"]);
    const reply = ctx.line.replies[0]?.messages;
    expect(reply?.map((message) => message.type === "text" ? message.text : "")).toEqual([
      "ได้ยินว่า: ช่วยเล่าเรื่องตลกสักเรื่อง",
      "ตอบกลับ: ช่วยเล่าเรื่องตลกสักเรื่อง",
    ]);
    const history = await ctx.repo.recentMessages("U1", 5);
    expect(history.some((message) => message.role === "user" && message.content === "ช่วยเล่าเรื่องตลกสักเรื่อง")).toBe(true);
  });

  it("rejects oversized audio before calling the AI", async () => {
    const ctx = createTestDeps();
    const transcribeAudio = vi.fn(async () => "should not run");
    ctx.deps.ai = { ...ctx.deps.ai, enabled: true, transcribeAudio };
    const messages = await handleAudio("U1", {
      bytes: new Uint8Array(20 * 1024 * 1024 + 1),
      contentType: "audio/m4a",
    }, ctx.deps);

    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(messages[0]).toMatchObject({ type: "text", text: expect.stringContaining("20 MB") });
  });

  it("does not send unsupported content types to the transcription provider", async () => {
    const ctx = createTestDeps();
    const transcribeAudio = vi.fn(async () => "should not run");
    ctx.deps.ai = { ...ctx.deps.ai, enabled: true, transcribeAudio };
    const messages = await handleAudio("U1", {
      bytes: Buffer.from("not audio"),
      contentType: "text/plain",
    }, ctx.deps);

    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(messages[0]).toMatchObject({ type: "text", text: expect.stringContaining("ไม่ใช่รูปแบบเสียง") });
  });

  it("returns a clear response when AI transcription is not configured", async () => {
    const ctx = createTestDeps();
    const messages = await handleAudio("U1", {
      bytes: Buffer.from("voice"),
      contentType: "audio/m4a",
    }, ctx.deps);

    expect(messages[0]).toMatchObject({ type: "text", text: expect.stringContaining("ถอดเสียงยังไม่พร้อม") });
  });
});

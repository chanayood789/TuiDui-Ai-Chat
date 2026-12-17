import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { handleWebhookRequest } from "@/src/http/webhook";
import { createTestDeps } from "./helpers";

const SECRET = "channel-secret";

function sign(body: string): string {
  return createHmac("SHA256", SECRET).update(body).digest("base64");
}

function body(text: string) {
  return JSON.stringify({
    events: [
      {
        type: "message",
        webhookEventId: "evt-1",
        replyToken: "reply-1",
        timestamp: 1,
        source: { type: "user", userId: "U1" },
        message: { id: "m1", type: "text", text },
      },
    ],
  });
}

describe("LINE webhook signature", () => {
  it("rejects a missing or invalid signature", async () => {
    const ctx = createTestDeps();
    const raw = body("จำไว้ว่า ฉันแพ้กุ้ง");
    const missing = await handleWebhookRequest({ rawBody: raw, signature: null, channelSecret: SECRET, deps: ctx.deps });
    const invalid = await handleWebhookRequest({ rawBody: raw, signature: "nope", channelSecret: SECRET, deps: ctx.deps });
    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
    expect(await ctx.repo.listMemories("U1")).toHaveLength(0);
  });

  it("accepts a valid signature, replies, and ignores a duplicate delivery", async () => {
    const ctx = createTestDeps();
    const raw = body("จำไว้ว่า ฉันแพ้กุ้ง");
    const signature = sign(raw);
    const first = await handleWebhookRequest({ rawBody: raw, signature, channelSecret: SECRET, deps: ctx.deps });
    const second = await handleWebhookRequest({ rawBody: raw, signature, channelSecret: SECRET, deps: ctx.deps });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(ctx.line.replies).toHaveLength(1);
    expect(await ctx.repo.listMemories("U1")).toHaveLength(1);
    expect((await ctx.repo.listMemories("U1"))[0]?.content).toContain("แพ้กุ้ง");
  });

  it("returns 503 and releases a failed event so LINE can retry it", async () => {
    const ctx = createTestDeps();
    const raw = body("จำไว้ว่า ฉันแพ้กุ้ง");
    const signature = sign(raw);
    const reply = ctx.line.reply.bind(ctx.line);
    const push = ctx.line.push.bind(ctx.line);
    ctx.line.reply = async () => { throw new Error("reply unavailable"); };
    ctx.line.push = async () => { throw new Error("push unavailable"); };

    const failed = await handleWebhookRequest({ rawBody: raw, signature, channelSecret: SECRET, deps: ctx.deps });
    expect(failed.status).toBe(503);
    expect(failed.body).toMatchObject({ ok: false, error: "event_processing_failed" });

    ctx.line.reply = reply;
    ctx.line.push = push;
    const retried = await handleWebhookRequest({ rawBody: raw, signature, channelSecret: SECRET, deps: ctx.deps });
    expect(retried.status).toBe(200);
    expect(ctx.line.replies).toHaveLength(1);
    expect(await ctx.repo.listMemories("U1")).toHaveLength(1);
  });

  it("returns 400 for a signed body that is not JSON", async () => {
    const ctx = createTestDeps();
    const raw = "not-json";
    const result = await handleWebhookRequest({ rawBody: raw, signature: sign(raw), channelSecret: SECRET, deps: ctx.deps });
    expect(result.status).toBe(400);
  });
});

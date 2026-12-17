import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleWebhookRequest } from "@/src/http/webhook";
import { recordOpsEvent } from "@/src/ops/monitor";
import type { IncomingEvent } from "@/src/line/types";
import { createTestDeps } from "./helpers";

vi.mock("@/src/ops/monitor", () => ({
  recordOpsEvent: vi.fn().mockResolvedValue(undefined),
}));

const SECRET = "channel-secret";
function sign(body: string): string {
  return createHmac("SHA256", SECRET).update(body).digest("base64");
}

describe("webhook operations monitoring", () => {
  it("records only aggregate delivery metadata for a successful delivery", async () => {
    const ctx = createTestDeps();
    const event: IncomingEvent = {
      type: "message",
      webhookEventId: "event-ops-1",
      replyToken: "reply-1",
      timestamp: 1,
      source: { type: "user", userId: "U-private" },
      message: { id: "message-private", type: "text", text: "ข้อความส่วนตัว" },
    };
    const rawBody = JSON.stringify({ events: [event] });
    const result = await handleWebhookRequest({
      rawBody,
      signature: sign(rawBody),
      channelSecret: SECRET,
      deps: ctx.deps,
    });

    expect(result.status).toBe(200);
    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "webhook:delivery",
      status: "ok",
      details: expect.objectContaining({ received: 1, processed: 1, duplicates: 0, failed: 0 }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("ข้อความส่วนตัว");
    expect(recorded).not.toContain("U-private");
    expect(recorded).not.toContain("message-private");
  });

  it("records a degraded delivery when an event fails", async () => {
    const ctx = createTestDeps();
    ctx.line.reply = async () => { throw new Error("LINE unavailable"); };
    ctx.line.push = async () => { throw new Error("LINE unavailable"); };
    const event: IncomingEvent = {
      type: "message",
      webhookEventId: "event-ops-failed",
      replyToken: "reply-1",
      timestamp: 1,
      source: { type: "user", userId: "U1" },
      message: { id: "message-1", type: "text", text: "hello" },
    };
    const rawBody = JSON.stringify({ events: [event] });
    const result = await handleWebhookRequest({
      rawBody,
      signature: sign(rawBody),
      channelSecret: SECRET,
      deps: ctx.deps,
    });

    expect(result.status).toBe(503);
    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "webhook:delivery",
      status: "degraded",
      details: expect.objectContaining({ received: 1, processed: 0, duplicates: 0, failed: 1 }),
    });
  });
});

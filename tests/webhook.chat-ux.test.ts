import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleWebhookRequest } from "@/src/http/webhook";
import type { IncomingEvent } from "@/src/line/types";
import { createTestDeps } from "./helpers";

const SECRET = "channel-secret";

function sign(body: string): string {
  return createHmac("SHA256", SECRET).update(body).digest("base64");
}

function deliver(ctx: ReturnType<typeof createTestDeps>, event: IncomingEvent) {
  const raw = JSON.stringify({ events: [event] });
  return handleWebhookRequest({ rawBody: raw, signature: sign(raw), channelSecret: SECRET, deps: ctx.deps });
}

function textEvent(text = "สวัสดี", extra: Partial<IncomingEvent> = {}): IncomingEvent {
  return {
    type: "message",
    webhookEventId: "evt-text",
    replyToken: "reply-1",
    timestamp: 1,
    source: { type: "user", userId: "U1" },
    message: { id: "m1", type: "text", text, markAsReadToken: "read-token" },
    ...extra,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("webhook chat signals", () => {
  it("marks a 1:1 message read and shows typing before the handler touches the database", async () => {
    const ctx = createTestDeps();
    let readSettled = false;
    let loadingSawReadInFlight = false;
    ctx.line.markAsRead = (token) => {
      expect(token).toBe("read-token");
      return new Promise((resolve) => {
        setTimeout(() => {
          readSettled = true;
          resolve();
        }, 40);
      });
    };
    ctx.line.startLoadingAnimation = () => {
      loadingSawReadInFlight = !readSettled;
      return new Promise((resolve) => {
        setTimeout(() => resolve(), 15);
      });
    };
    const ensure = ctx.repo.ensureUser.bind(ctx.repo);
    ctx.repo.ensureUser = async (userId, defaults) => {
      expect(readSettled).toBe(true);
      expect(loadingSawReadInFlight).toBe(true);
      return ensure(userId, defaults);
    };

    const result = await deliver(ctx, textEvent());
    expect(result.status).toBe(200);
    expect(ctx.line.replies).toHaveLength(1);
    expect(ctx.line.replies[0]?.messages.map((message) => (message.type === "text" ? message.text : ""))).toEqual(
      expect.arrayContaining([expect.stringContaining("ครับ")]),
    );
  });

  it("shows typing without a read receipt when the message has no token", async () => {
    const ctx = createTestDeps();
    const event = textEvent("สวัสดี");
    event.message = { id: "m1", type: "text", text: "สวัสดี" };
    const result = await deliver(ctx, event);
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([{ chatId: "U1", loadingSeconds: undefined }]);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("trims the read token and ignores a blank one", async () => {
    const ctx = createTestDeps();
    const padded = textEvent();
    padded.webhookEventId = "evt-pad";
    padded.message = { id: "m1", type: "text", text: "สวัสดี", markAsReadToken: "  read-token  " };
    await deliver(ctx, padded);
    expect(ctx.line.reads).toEqual(["read-token"]);

    const blank = textEvent();
    blank.webhookEventId = "evt-blank";
    blank.message = { id: "m2", type: "text", text: "สวัสดี", markAsReadToken: "   " };
    await deliver(ctx, blank);
    expect(ctx.line.reads).toEqual(["read-token"]);
    expect(ctx.line.loadings).toHaveLength(2);
  });

  it("ignores a non-string read token and still shows typing", async () => {
    const ctx = createTestDeps();
    const event = textEvent();
    event.message = { id: "m1", type: "text", text: "สวัสดี", markAsReadToken: 12 as unknown as string };
    await deliver(ctx, event);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([{ chatId: "U1", loadingSeconds: undefined }]);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("starts typing for a 1:1 postback and does not mark it read", async () => {
    const ctx = createTestDeps();
    const result = await deliver(ctx, {
      type: "postback",
      webhookEventId: "evt-postback",
      replyToken: "reply-post",
      timestamp: 2,
      source: { type: "user", userId: "U1" },
      postback: { data: "a=wipe_no" },
      message: { markAsReadToken: "not-a-message-event" },
    });
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([{ chatId: "U1", loadingSeconds: undefined }]);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("does not signal follow events", async () => {
    const ctx = createTestDeps();
    const result = await deliver(ctx, {
      type: "follow",
      webhookEventId: "evt-follow",
      replyToken: "reply-follow",
      timestamp: 3,
      source: { type: "user", userId: "U1" },
    });
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([]);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it.each(["group", "room", undefined])("does not signal when source type is %s", async (sourceType) => {
    const ctx = createTestDeps();
    const event = textEvent("สวัสดี", { webhookEventId: `evt-${sourceType ?? "missing"}` });
    event.source = sourceType ? { type: sourceType, userId: "U1" } : { userId: "U1" };
    event.message = { id: "m1", type: "text", text: "สวัสดี", markAsReadToken: "group-token" };
    const result = await deliver(ctx, event);
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([]);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("signals only the 1:1 event when a group event is in the same delivery", async () => {
    const ctx = createTestDeps();
    const raw = JSON.stringify({
      events: [
        textEvent("สวัสดี", { webhookEventId: "evt-user" }),
        {
          type: "message",
          webhookEventId: "evt-group",
          replyToken: "reply-group",
          timestamp: 2,
          source: { type: "group", userId: "U1" },
          message: { id: "m2", type: "text", text: "สวัสดี", markAsReadToken: "group-token" },
        },
      ],
    });
    const result = await handleWebhookRequest({
      rawBody: raw,
      signature: sign(raw),
      channelSecret: SECRET,
      deps: ctx.deps,
    });
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual(["read-token"]);
    expect(ctx.line.loadings).toEqual([{ chatId: "U1", loadingSeconds: undefined }]);
    expect(ctx.line.replies).toHaveLength(2);
  });

  it("marks an image read and shows typing before downloading the file", async () => {
    const ctx = createTestDeps();
    const order: string[] = [];
    ctx.line.markAsRead = async (token) => {
      order.push(`read:${token}`);
    };
    ctx.line.startLoadingAnimation = async (chatId) => {
      order.push(`load:${chatId}`);
    };
    const download = ctx.line.getMessageContent.bind(ctx.line);
    ctx.line.getMessageContent = async (messageId) => {
      order.push(`content:${messageId}`);
      return download(messageId);
    };
    ctx.deps.files = { async save(input) { return { stored: true, url: null, pathname: `tuidui/U1/${input.filename}` }; } };
    const result = await deliver(ctx, {
      type: "message",
      webhookEventId: "evt-image",
      replyToken: "reply-image",
      timestamp: 4,
      source: { type: "user", userId: "U1" },
      message: { id: "img-1", type: "image", markAsReadToken: "image-token" },
    });
    expect(result.status).toBe(200);
    expect(order).toEqual(["read:image-token", "load:U1", "content:img-1"]);
    expect(ctx.line.replies).toHaveLength(1);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    const reply = ctx.line.replies[0]?.messages[0];
    expect(reply?.type).toBe("text");
    if (reply?.type === "text") {
      expect(reply.text).toContain("คลัง");
      expect(reply.text).not.toContain("https://");
      expect(reply.quickReply?.items.map((item) => (item.action.type === "postback" ? item.action.data : item.action.type))).toEqual([
        "action=img_save&mid=img-1",
        "action=img_analyze&mid=img-1",
      ]);
    }
  });

  it("routes incoming sticker messages into the conversation flow after signaling", async () => {
    const ctx = createTestDeps();
    const result = await deliver(ctx, {
      type: "message",
      webhookEventId: "evt-sticker",
      replyToken: "reply-sticker",
      timestamp: 5,
      source: { type: "user", userId: "U1" },
      message: { id: "sticker-1", type: "sticker", keywords: ["ありがとう", "感謝"], packageId: "446", stickerId: "1988", markAsReadToken: "sticker-token" },
    });
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual(["sticker-token"]);
    expect(ctx.line.loadings.map((item) => item.chatId)).toEqual(["U1"]);
    expect(ctx.line.replies[0]?.messages[0]).toMatchObject({ type: "text" });
    const text = ctx.line.replies[0]?.messages[0];
    expect(text && text.type === "text" ? text.text : "").toContain("ยังไม่ได้เชื่อม AI");
    expect(text && text.type === "text" ? text.text : "").not.toContain("รับได้เฉพาะข้อความ");
  });


  it("passes LINE sticker keywords to the AI with a no-guess instruction", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    let capturedUser = "";
    ctx.deps.ai.chat = async ({ user }) => {
      capturedUser = user;
      return "เข้าใจแล้วครับ";
    };
    const result = await deliver(ctx, {
      type: "message",
      webhookEventId: "evt-sticker-meaning",
      replyToken: "reply-sticker-meaning",
      timestamp: 7,
      source: { type: "user", userId: "U1" },
      message: {
        id: "sticker-meaning",
        type: "sticker",
        packageId: "446",
        stickerId: "1988",
        keywords: ["ありがとう", "感謝"],
      },
    });
    expect(result.status).toBe(200);
    expect(capturedUser).toContain("ありがとう");
    expect(capturedUser).toContain("感謝");
    expect(capturedUser).toContain("บริบทบทสนทนาก่อนหน้า");
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("pushes when there is no reply token, after the signals finish", async () => {
    const ctx = createTestDeps();
    const order: string[] = [];
    ctx.line.markAsRead = async () => {
      order.push("read");
    };
    ctx.line.startLoadingAnimation = async () => {
      order.push("load");
    };
    const push = ctx.line.push.bind(ctx.line);
    ctx.line.push = async (to, messages) => {
      order.push("push");
      return push(to, messages);
    };
    const event = textEvent();
    delete event.replyToken;
    const result = await deliver(ctx, event);
    expect(result.status).toBe(200);
    expect(order).toEqual(["read", "load", "push"]);
    expect(ctx.line.replies).toHaveLength(0);
    expect(ctx.line.pushed).toHaveLength(1);
  });

  it("still replies when either signal throws, and a retry does not run again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createTestDeps();
    let loadingCalled = false;
    ctx.line.markAsRead = () => {
      throw new Error("read down");
    };
    ctx.line.startLoadingAnimation = async () => {
      loadingCalled = true;
      throw new Error("load down");
    };
    const event = textEvent("สวัสดี", { webhookEventId: "evt-fail" });
    event.message = { id: "m1", type: "text", text: "สวัสดี", markAsReadToken: "super-secret-token" };
    const first = await deliver(ctx, event);
    const second = await deliver(ctx, event);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(loadingCalled).toBe(true);
    expect(ctx.line.replies).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("read down");
    expect(logged).toContain("load down");
    expect(logged).toContain("LINE chat signal failed");
    expect(logged).not.toContain("super-secret-token");
  });

  it("does not flash typing again when LINE redelivers an event already claimed", async () => {
    const ctx = createTestDeps();
    const event = textEvent("สวัสดี", { webhookEventId: "evt-dup" });
    await deliver(ctx, event);
    await deliver(ctx, event);
    expect(ctx.line.reads).toEqual(["read-token"]);
    expect(ctx.line.loadings).toHaveLength(1);
    expect(ctx.line.replies).toHaveLength(1);
  });

  it("does not signal a 1:1 event that has no user id", async () => {
    const ctx = createTestDeps();
    const result = await deliver(ctx, {
      type: "message",
      webhookEventId: "evt-anon",
      replyToken: "reply-anon",
      timestamp: 6,
      source: { type: "user" },
      message: { id: "m1", type: "text", text: "สวัสดี", markAsReadToken: "read-token" },
    });
    expect(result.status).toBe(200);
    expect(ctx.line.reads).toEqual([]);
    expect(ctx.line.loadings).toEqual([]);
    expect(ctx.line.replies).toHaveLength(0);
  });
});

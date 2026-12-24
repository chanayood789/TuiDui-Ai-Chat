import { welcomeText } from "@/src/bot/persona";
import { handleAudio, handleFile, handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { handleIncomingSticker } from "@/src/bot/sticker";
import type { BotDeps } from "@/src/bot/types";
import { textMessage } from "@/src/line/messages";
import { isValidLineSignature } from "@/src/line/signature";
import type { IncomingEvent, LineGateway, LineMessage } from "@/src/line/types";
import { recordOpsEvent } from "@/src/ops/monitor";

export interface WebhookResult {
  status: number;
  body: { ok: boolean; error?: string };
}

function eventKey(event: IncomingEvent): string {
  if (event.webhookEventId) return event.webhookEventId;
  const messageId = event.message?.id ?? event.postback?.data ?? "";
  return `${event.source?.userId ?? "anon"}:${event.timestamp ?? 0}:${event.type}:${messageId}`;
}

async function messagesFor(event: IncomingEvent, deps: BotDeps): Promise<LineMessage[] | null> {
  const userId = event.source?.userId;
  if (!userId) return null;
  if (event.type === "follow") return [textMessage(welcomeText())];
  if (event.type === "postback" && event.postback?.data) return handlePostback(userId, event.postback.data, deps);
  if (event.type === "message" && event.message?.type === "text" && event.message.text) {
    const quoted = typeof event.message.quotedMessageId === "string" ? event.message.quotedMessageId.trim() : "";
    return handleText(userId, event.message.text, deps, quoted ? { quotedMessageId: quoted } : {});
  }
  if (event.type === "message" && event.message?.type === "sticker") {
    const keywords = Array.isArray(event.message.keywords)
      ? event.message.keywords.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    const stickerText = typeof event.message.text === "string" ? event.message.text.trim() : "";
    return handleIncomingSticker(userId, { keywords, text: stickerText }, deps);
  }
  if (event.type === "message" && event.message?.type === "image" && event.message.id) {
    const content = await deps.line.getMessageContent(event.message.id);
    return handleImage(userId, { messageId: event.message.id, bytes: content.data, contentType: content.contentType }, deps);
  }
  if (event.type === "message" && event.message?.type === "audio" && event.message.id) {
    const content = await deps.line.getMessageContent(event.message.id);
    return handleAudio(
      userId,
      {
        messageId: event.message.id,
        bytes: content.data,
        contentType: content.contentType,
        duration: event.message.duration,
      },
      deps,
    );
  }
  if (event.type === "message" && event.message?.type === "file" && event.message.id) {
    const content = await deps.line.getMessageContent(event.message.id);
    return handleFile(
      userId,
      {
        messageId: event.message.id,
        filename: event.message.fileName || "file",
        bytes: content.data,
        contentType: content.contentType,
      },
      deps,
    );
  }
  if (event.type === "message") return [textMessage("ตุ๋ยดุ้ยรับได้เฉพาะข้อความ รูป เสียง และไฟล์ครับ")];
  return null;
}

function oneToOneUserId(event: IncomingEvent): string | null {
  if (event.source?.type !== "user") return null;
  const userId = event.source.userId;
  if (typeof userId !== "string") return null;
  const trimmed = userId.trim();
  return trimmed || null;
}

function readToken(event: IncomingEvent): string | null {
  if (event.type !== "message") return null;
  const token = event.message?.markAsReadToken;
  if (typeof token !== "string") return null;
  const trimmed = token.trim();
  return trimmed || null;
}

/** Read receipt and typing bubble, before database or model work. Failures stay local. */
async function runChatSignals(event: IncomingEvent, line: LineGateway): Promise<void> {
  if (event.type !== "message" && event.type !== "postback") return;
  const userId = oneToOneUserId(event);
  if (!userId) return;
  const tasks: Array<Promise<void>> = [];
  const token = readToken(event);
  // Promise.resolve().then starts both calls even if one throws before returning a promise.
  if (token) tasks.push(Promise.resolve().then(() => line.markAsRead(token)));
  tasks.push(Promise.resolve().then(() => line.startLoadingAnimation(userId)));
  const results = await Promise.allSettled(tasks);
  for (const result of results) {
    if (result.status === "rejected") {
      const reason = result.reason as unknown;
      console.warn("LINE chat signal failed", reason instanceof Error ? reason.message : reason);
    }
  }
}

async function processEvent(event: IncomingEvent, deps: BotDeps): Promise<void> {
  await runChatSignals(event, deps.line);
  const userId = event.source?.userId;
  const messages = await messagesFor(event, deps);
  if (!messages?.length || !userId) return;
  if (event.replyToken) {
    try {
      await deps.line.reply(event.replyToken, messages);
      return;
    } catch (error) {
      console.error("line reply failed", error instanceof Error ? error.message : error);
    }
  }
  await deps.line.push(userId, messages);
}

export async function handleWebhookRequest(input: {
  rawBody: string;
  signature: string | null;
  channelSecret: string;
  deps: BotDeps;
}): Promise<WebhookResult> {
  if (!isValidLineSignature(input.rawBody, input.channelSecret, input.signature)) {
    return { status: 401, body: { ok: false, error: "invalid_signature" } };
  }
  let payload: { events?: IncomingEvent[] };
  try {
    payload = JSON.parse(input.rawBody) as { events?: IncomingEvent[] };
  } catch {
    return { status: 400, body: { ok: false, error: "invalid_json" } };
  }
  const events = Array.isArray(payload.events) ? payload.events : [];
  const startedAt = Date.now();
  let failed = 0;
  let processed = 0;
  let duplicates = 0;
  for (const event of events) {
    const key = eventKey(event);
    let claimed = false;
    try {
      claimed = await input.deps.repo.claimEvent(key);
      if (!claimed) {
        duplicates += 1;
        continue;
      }
      // Claim before the read receipt so a retry after a reply does not flash typing again.
      await processEvent(event, input.deps);
      processed += 1;
    } catch (error) {
      failed += 1;
      console.error("webhook event failed", error instanceof Error ? error.message : error);
      if (claimed) {
        try {
          await input.deps.repo.releaseEvent(key);
        } catch (releaseError) {
          console.error("webhook event claim release failed", releaseError instanceof Error ? releaseError.message : releaseError);
        }
      }
    }
  }
  await recordOpsEvent({
    kind: "webhook:delivery",
    status: failed > 0 ? "degraded" : "ok",
    details: { received: events.length, processed, duplicates, failed, durationMs: Date.now() - startedAt },
  });
  // A 5xx allows LINE webhook redelivery when webhook redelivery is enabled.
  // Successfully processed events remain claimed, so a batch retry won't replay them.
  return failed > 0
    ? { status: 503, body: { ok: false, error: "event_processing_failed" } }
    : { status: 200, body: { ok: true } };
}

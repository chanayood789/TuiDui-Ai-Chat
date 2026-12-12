import { welcomeText } from "@/src/bot/persona";
import { handleFile, handleImage, handlePostback, handleText } from "@/src/bot/handle";
import type { BotDeps } from "@/src/bot/types";
import { textMessage } from "@/src/line/messages";
import { isValidLineSignature } from "@/src/line/signature";
import type { IncomingEvent, LineMessage } from "@/src/line/types";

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
    return handleText(userId, event.message.text, deps);
  }
  if (event.type === "message" && event.message?.type === "image" && event.message.id) {
    const content = await deps.line.getMessageContent(event.message.id);
    return handleImage(userId, { messageId: event.message.id, bytes: content.data, contentType: content.contentType }, deps);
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
  if (event.type === "message") return [textMessage("ตุ๋ยดุ้ยรับได้เฉพาะข้อความ รูป และไฟล์ค่ะ")];
  return null;
}

async function processEvent(event: IncomingEvent, deps: BotDeps): Promise<void> {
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
  for (const event of events) {
    const key = eventKey(event);
    let claimed = false;
    try {
      claimed = await input.deps.repo.claimEvent(key);
      if (!claimed) continue;
      await processEvent(event, input.deps);
    } catch (error) {
      console.error("webhook event failed", error instanceof Error ? error.message : error);
      if (claimed) await input.deps.repo.releaseEvent(key);
    }
  }
  return { status: 200, body: { ok: true } };
}

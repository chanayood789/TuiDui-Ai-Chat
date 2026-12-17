import { messagingApi } from "@line/bot-sdk";
import { attachDefaultQuickReply } from "@/src/line/quick-reply";
import type { LineContent, LineGateway, LineMessage } from "@/src/line/types";
import { recordOpsEvent } from "@/src/ops/monitor";

const MARK_AS_READ_URL = "https://api.line.me/v2/bot/chat/markAsRead";
const LOADING_URL = "https://api.line.me/v2/bot/chat/loading/start";
const DEFAULT_TIMEOUT_MS = 4_000;

/** LINE accepts 5–60 in steps of 5. Twenty seconds covers a normal reply and stops when we send it. */
export const DEFAULT_LOADING_SECONDS = 20;

export interface LineClientOptions {
  appBaseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function normalizeLoadingSeconds(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return DEFAULT_LOADING_SECONDS;
  if (value < 5 || value > 60 || value % 5 !== 0) return DEFAULT_LOADING_SECONDS;
  return value;
}

function resolveTimeout(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS;
  return value;
}

function warnLine(action: string, detail: string): void {
  console.warn(`LINE ${action} ${detail}`);
}

function recordLineAttempt(input: {
  action: string;
  status: "ok" | "failed" | "degraded";
  startedAt: number;
  statusCode?: number;
  errorType?: "network";
}): void {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "";
  if (!databaseUrl) return;
  void recordOpsEvent({
    kind: "line:request",
    status: input.status,
    details: {
      action: input.action,
      latencyMs: Date.now() - input.startedAt,
      ...(input.statusCode === undefined ? {} : { statusCode: input.statusCode }),
      ...(input.errorType ? { errorType: input.errorType } : {}),
    },
  });
}

function responseStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { statusCode?: unknown; status?: unknown; response?: { status?: unknown } };
  for (const value of [candidate.statusCode, candidate.status, candidate.response?.status]) {
    if (typeof value === "number" && Number.isInteger(value)) return value;
  }
  return undefined;
}

async function trackLineCall<T>(action: string, operation: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    recordLineAttempt({ action, status: "ok", startedAt });
    return result;
  } catch (error) {
    const statusCode = responseStatus(error);
    recordLineAttempt({
      action,
      status: statusCode === undefined || statusCode === 429 || statusCode >= 500 ? "degraded" : "failed",
      startedAt,
      ...(statusCode === undefined ? { errorType: "network" as const } : { statusCode }),
    });
    throw error;
  }
}

async function postLineJson(input: {
  action: string;
  token: string;
  url: string;
  body: unknown;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<void> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const response = await input.fetchImpl(input.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input.body),
      signal: controller.signal,
    });
    recordLineAttempt({
      action: input.action,
      status: response.ok ? "ok" : response.status === 429 || response.status >= 500 ? "degraded" : "failed",
      startedAt,
      statusCode: response.status,
    });
    if (!response.ok) warnLine(input.action, `failed: HTTP ${response.status}`);
    try {
      await response.arrayBuffer();
    } catch {
      // A body read error must not surface after the chat action itself has been handled.
    }
  } catch (error) {
    recordLineAttempt({ action: input.action, status: "degraded", startedAt, errorType: "network" });
    const message = error instanceof Error ? error.message : String(error);
    warnLine(input.action, `failed: ${message}`);
  } finally {
    clearTimeout(timer);
  }
}

export function createLineGateway(token: string, options: LineClientOptions = {}): LineGateway {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = resolveTimeout(options.timeoutMs);
  const appBaseUrl = options.appBaseUrl;
  const client = token ? new messagingApi.MessagingApiClient({ channelAccessToken: token }) : null;

  return {
    async reply(replyToken, messages) {
      if (!client) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      const prepared = attachDefaultQuickReply(messages, appBaseUrl);
      await trackLineCall("reply", () => client.replyMessage({
        replyToken,
        messages: prepared as unknown as messagingApi.Message[],
      }));
    },
    async push(to, messages) {
      if (!client) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      await trackLineCall("push", () => client.pushMessage({
        to,
        messages: messages as unknown as messagingApi.Message[],
      }));
    },
    async pushWithRetryKey(to, messages, retryKey) {
      if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      await trackLineCall("pushWithRetryKey", async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetchImpl("https://api.line.me/v2/bot/message/push", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
              "X-Line-Retry-Key": retryKey,
            },
            body: JSON.stringify({ to, messages }),
            signal: controller.signal,
          });
          if (response.status === 409) return;
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw Object.assign(
              new Error("LINE push failed: HTTP " + response.status + (detail ? " - " + detail.slice(0, 200) : "")),
              { statusCode: response.status },
            );
          }
        } finally {
          clearTimeout(timer);
        }
      });
    },
    async getMessageContent(messageId): Promise<LineContent> {
      if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      return trackLineCall("getMessageContent", async () => {
        const response = await fetchImpl(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) throw Object.assign(new Error(`LINE content download failed: ${response.status}`), { statusCode: response.status });
        return {
          data: Buffer.from(await response.arrayBuffer()),
          contentType: response.headers.get("content-type") || "application/octet-stream",
        };
      });
    },
    async markAsRead(markAsReadToken) {
      const readToken = markAsReadToken.trim();
      if (!token) {
        warnLine("markAsRead", "skipped: channel access token is not set");
        return;
      }
      if (!readToken) {
        warnLine("markAsRead", "skipped: markAsReadToken is empty");
        return;
      }
      await postLineJson({
        action: "markAsRead",
        token,
        url: MARK_AS_READ_URL,
        body: { markAsReadToken: readToken },
        fetchImpl,
        timeoutMs,
      });
    },
    async startLoadingAnimation(chatId, loadingSeconds) {
      const id = chatId.trim();
      if (!token) {
        warnLine("startLoadingAnimation", "skipped: channel access token is not set");
        return;
      }
      if (!id) {
        warnLine("startLoadingAnimation", "skipped: chatId is empty");
        return;
      }
      await postLineJson({
        action: "startLoadingAnimation",
        token,
        url: LOADING_URL,
        body: { chatId: id, loadingSeconds: normalizeLoadingSeconds(loadingSeconds) },
        fetchImpl,
        timeoutMs,
      });
    },
  };
}

export type { LineMessage };

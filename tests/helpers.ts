import type { AiClient } from "@/src/ai/client";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import { messagePlainText } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";
import { bkkDateTime } from "@/src/time/bangkok";

export const NOW = bkkDateTime(2026, 4, 8, 10, 0);

export function plain(messages: LineMessage[]): string {
  return messages.map((message) => messagePlainText(message)).join("\n");
}

export function createFakeLine() {
  const pushed: Array<{ to: string; messages: LineMessage[] }> = [];
  const replies: Array<{ token: string; messages: LineMessage[] }> = [];
  const contents = new Map<string, { data: Buffer; contentType: string }>();
  const reads: string[] = [];
  const loadings: Array<{ chatId: string; loadingSeconds: number | undefined }> = [];
  const acceptedRetryKeys = new Set<string>();
  const retryKeys: string[] = [];
  return {
    pushed,
    replies,
    contents,
    reads,
    loadings,
    async push(to: string, messages: LineMessage[]) {
      pushed.push({ to, messages });
    },
    async pushWithRetryKey(to: string, messages: LineMessage[], retryKey: string) {
      retryKeys.push(retryKey);
      if (acceptedRetryKeys.has(retryKey)) return;
      acceptedRetryKeys.add(retryKey);
      pushed.push({ to, messages });
    },
    retryKeys,
    async reply(token: string, messages: LineMessage[]) {
      replies.push({ token, messages });
    },
    async getMessageContent(messageId: string) {
      return contents.get(messageId) ?? { data: Buffer.from("hello"), contentType: "text/plain" };
    },
    async markAsRead(markAsReadToken: string) {
      reads.push(markAsReadToken);
    },
    async startLoadingAnimation(chatId: string, loadingSeconds?: number) {
      loadings.push({ chatId, loadingSeconds });
    },
  };
}

const disabledAi: AiClient = {
  enabled: false,
  provider: "none",
  async chat() {
    throw new Error("AI is not configured");
  },
  async describeImage() {
    return "สรุปรูป: ใบเสร็จค่าไฟ";
  },
  async summarizeDocument({ text }) {
    return `สรุปเอกสาร: ${text.slice(0, 80)}`;
  },
};

export function createTestDeps(now = NOW) {
  const repo = new MemoryRepository();
  const line = createFakeLine();
  let clock = now;
  const config = loadConfig({
    AI_PROVIDER: "gemini",
    CRON_SECRET: "test-secret",
    LINE_CHANNEL_SECRET: "channel-secret",
    LINE_CHANNEL_ACCESS_TOKEN: "token",
    MORNING_SUMMARY_DEFAULT: "08:00",
    APP_BASE_URL: "https://tuidui.example",
  });
  const deps: BotDeps = {
    config,
    repo,
    ai: disabledAi,
    line,
    files: {
      async save() {
        return { stored: false, url: null, pathname: null };
      },
    },
    now: () => clock,
  };
  return {
    deps,
    repo,
    line,
    setNow(next: Date) {
      clock = next;
    },
    enableAi() {
      deps.ai = { ...disabledAi, enabled: true, provider: "gemini" };
    },
  };
}

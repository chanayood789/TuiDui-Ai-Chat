import { messagingApi } from "@line/bot-sdk";
import type { LineContent, LineGateway, LineMessage } from "@/src/line/types";

export function createLineGateway(token: string): LineGateway {
  const client = token ? new messagingApi.MessagingApiClient({ channelAccessToken: token }) : null;
  return {
    async reply(replyToken, messages) {
      if (!client) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      await client.replyMessage({
        replyToken,
        messages: messages as unknown as messagingApi.Message[],
      });
    },
    async push(to, messages) {
      if (!client) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      await client.pushMessage({
        to,
        messages: messages as unknown as messagingApi.Message[],
      });
    },
    async getMessageContent(messageId): Promise<LineContent> {
      if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
      const response = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(`LINE content download failed: ${response.status}`);
      return {
        data: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") || "application/octet-stream",
      };
    },
  };
}

export type { LineMessage };

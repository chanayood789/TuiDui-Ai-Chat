import { createAiClient } from "@/src/ai/client";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { createPostgresRepository } from "@/src/db/postgres";
import { createFileStore } from "@/src/files/store";
import { createLineGateway } from "@/src/line/client";

let cached: BotDeps | null = null;

export function getBotDeps(): BotDeps {
  if (cached) return cached;
  const config = loadConfig();
  if (!config.databaseUrl) throw new Error("DATABASE_URL is not set");
  cached = {
    config,
    repo: createPostgresRepository(config.databaseUrl),
    ai: createAiClient(config),
    line: createLineGateway(config.lineChannelAccessToken, { appBaseUrl: config.appBaseUrl }),
    files: createFileStore({
      blobToken: config.blobToken,
      blobAccess: config.blobAccess,
      r2: config.r2,
    }),
    now: () => new Date(),
  };
  return cached;
}

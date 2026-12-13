import { createAiClient } from "@/src/ai/client";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { createPostgresRepository } from "@/src/db/postgres";
import { createFileStore } from "@/src/files/store";
import { createLineGateway } from "@/src/line/client";
let cached:BotDeps|null=null;
export function getBotDeps():BotDeps{if(cached)return cached;const config=loadConfig();if(!config.databaseUrl)throw new Error("DATABASE_URL is not set");const repo=createPostgresRepository(config.databaseUrl);cached={config,repo,ai:createAiClient(config),line:createLineGateway(config.lineChannelAccessToken,{appBaseUrl:config.appBaseUrl}),files:createFileStore(config,(operation)=>repo.withStorageLock(operation)),now:()=>new Date()};return cached;}

import type { AiClient } from "@/src/ai/client";
import type { AppConfig } from "@/src/config";
import type { Repository } from "@/src/db/repository";
import type { FileStore } from "@/src/files/store";
import type { LineGateway } from "@/src/line/types";

export interface BotDeps {
  config: AppConfig;
  repo: Repository;
  ai: AiClient;
  line: LineGateway;
  files: FileStore;
  now: () => Date;
}

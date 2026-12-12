export type AiProviderName = "gemini" | "openai" | "openrouter";
export type BlobAccess = "public" | "private";

export interface AppConfig {
  lineChannelSecret: string;
  lineChannelAccessToken: string;
  databaseUrl: string;
  blobToken: string;
  blobAccess: BlobAccess;
  cronSecret: string;
  aiProvider: AiProviderName;
  geminiApiKey: string;
  openaiApiKey: string;
  openrouterApiKey: string;
  aiModel: string;
  aiVisionModel: string;
  aiMaxOutputTokens: number;
  morningSummaryDefault: string;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const providerRaw = clean(env.AI_PROVIDER).toLowerCase() || "gemini";
  const aiProvider: AiProviderName =
    providerRaw === "openai" || providerRaw === "openrouter" || providerRaw === "gemini"
      ? providerRaw
      : "gemini";
  const aiModel = clean(env.AI_MODEL) || "gemini-3.5-flash-lite";
  const maxTokens = Number(clean(env.AI_MAX_OUTPUT_TOKENS) || "700");
  const blobAccess = clean(env.BLOB_ACCESS).toLowerCase() === "private" ? "private" : "public";
  const morning = clean(env.MORNING_SUMMARY_DEFAULT) || "08:00";

  return {
    lineChannelSecret: clean(env.LINE_CHANNEL_SECRET),
    lineChannelAccessToken: clean(env.LINE_CHANNEL_ACCESS_TOKEN),
    databaseUrl:
      clean(env.DATABASE_URL) ||
      clean(env.POSTGRES_URL) ||
      clean(env.POSTGRES_PRISMA_URL) ||
      clean(env.POSTGRES_URL_NON_POOLING),
    blobToken: clean(env.BLOB_READ_WRITE_TOKEN),
    blobAccess,
    cronSecret: clean(env.CRON_SECRET),
    aiProvider,
    geminiApiKey: clean(env.GEMINI_API_KEY),
    openaiApiKey: clean(env.OPENAI_API_KEY),
    openrouterApiKey: clean(env.OPENROUTER_API_KEY),
    aiModel,
    aiVisionModel: clean(env.AI_VISION_MODEL) || aiModel,
    aiMaxOutputTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, 2048) : 700,
    morningSummaryDefault: /^\d{2}:\d{2}$/.test(morning) ? morning : "08:00",
  };
}

export type AiProviderName = "gemini" | "openai" | "openrouter";
export type BlobAccess = "public" | "private";

export const DEFAULT_FAST_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_SMART_MODEL = "gemini-4-hydrogen";
// gemini-2.5-flash-lite returns NOT_FOUND on keys that have never called a 2.5 model.
// gemini-2.5-flash is the GA id that still answers (and can ground) when a newer id 404s.
export const DEFAULT_FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-4-hydrogen"];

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
  aiSmartModel: string;
  aiFallbackModels: string[];
  aiVisionModel: string;
  aiMaxOutputTokens: number;
  morningSummaryDefault: string;
  liffId: string;
  lineLiffChannelId: string;
  appBaseUrl: string;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

export function dedupeModels(models: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const model of models) {
    const id = model.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseModelList(value: string | undefined, fallback: string[]): string[] {
  const raw = clean(value);
  if (!raw) return [...fallback];
  const parsed = dedupeModels(raw.split(","));
  return parsed.length > 0 ? parsed : [...fallback];
}

function resolveBaseUrl(env: Record<string, string | undefined>): string {
  const explicit = clean(env.APP_BASE_URL) || clean(env.NEXT_PUBLIC_APP_URL);
  if (explicit) return explicit.replace(/\/$/, "");
  const vercel = clean(env.VERCEL_PROJECT_PRODUCTION_URL) || clean(env.VERCEL_URL);
  if (!vercel) return "";
  const host = vercel.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `https://${host}`;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const providerRaw = clean(env.AI_PROVIDER).toLowerCase() || "gemini";
  const aiProvider: AiProviderName =
    providerRaw === "openai" || providerRaw === "openrouter" || providerRaw === "gemini"
      ? providerRaw
      : "gemini";
  const aiModel = clean(env.AI_MODEL) || DEFAULT_FAST_MODEL;
  const aiSmartModel = clean(env.AI_SMART_MODEL) || DEFAULT_SMART_MODEL;
  const maxTokens = Number(clean(env.AI_MAX_OUTPUT_TOKENS) || "700");
  const blobAccess = clean(env.BLOB_ACCESS).toLowerCase() === "private" ? "private" : "public";
  const morning = clean(env.MORNING_SUMMARY_DEFAULT) || "08:00";
  const liffId = clean(env.NEXT_PUBLIC_LIFF_ID) || clean(env.LIFF_ID);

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
    aiSmartModel,
    aiFallbackModels: parseModelList(env.AI_FALLBACK_MODELS, DEFAULT_FALLBACK_MODELS),
    aiVisionModel: clean(env.AI_VISION_MODEL) || aiModel,
    aiMaxOutputTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, 2048) : 700,
    morningSummaryDefault: /^\d{2}:\d{2}$/.test(morning) ? morning : "08:00",
    liffId,
    lineLiffChannelId: clean(env.LINE_LIFF_CHANNEL_ID),
    appBaseUrl: resolveBaseUrl(env),
  };
}

export function magicLinkSecret(config: Pick<AppConfig, "lineChannelSecret" | "cronSecret">): string {
  return config.lineChannelSecret || config.cronSecret;
}

export function liffChannelId(config: Pick<AppConfig, "lineLiffChannelId" | "liffId">): string {
  if (config.lineLiffChannelId) return config.lineLiffChannelId;
  return config.liffId.split("-")[0] ?? "";
}

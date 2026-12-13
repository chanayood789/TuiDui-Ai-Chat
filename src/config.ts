export type AiProviderName = "gemini" | "openai" | "openrouter";
export type BlobAccess = "public" | "private";
export type StorageProviderName = "r2" | "vercel-blob" | "none";

export interface R2Settings {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
}

export const DEFAULT_FAST_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_SMART_MODEL = "gemini-4-hydrogen";
// gemini-2.5-flash returns 404 "no longer available to new users" on this key.
export const DEFAULT_FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-4-hydrogen"];

export interface AppConfig {
  lineChannelSecret: string;
  lineChannelAccessToken: string;
  databaseUrl: string;
  blobToken: string;
  blobAccess: BlobAccess;
  /** Active file backend. R2 wins when its four required variables are set. */
  storage: StorageProviderName;
  /** Present only when every required R2 variable is usable. */
  r2: R2Settings | null;
  cronSecret: string;
  aiProvider: AiProviderName;
  /** First configured Gemini key. Kept so existing callers stay compatible. */
  geminiApiKey: string;
  /** Every configured Gemini key, in failover order, with duplicates removed. */
  geminiApiKeys: string[];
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

function dedupeTrimmed(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function dedupeModels(models: string[]): string[] {
  return dedupeTrimmed(models);
}

const NUMBERED_GEMINI_KEY_SLOTS = [2, 3, 4, 5] as const;

/** Split a comma- or newline-separated key list. Empty segments are dropped. */
export function parseGeminiKeyList(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Read both GEMINI_API_KEY_2 and GEMINI_API_KEY2 for one slot. Underscore wins ties. */
function numberedGeminiKeys(env: Record<string, string | undefined>, slot: number): string[] {
  return [clean(env[`GEMINI_API_KEY_${slot}`]), clean(env[`GEMINI_API_KEY${slot}`])];
}

/**
 * Failover order: GEMINI_API_KEYS, then GEMINI_API_KEY, then slots 2..5.
 * Each slot reads GEMINI_API_KEY_<n> and then GEMINI_API_KEY<n>.
 * Values are trimmed. Blanks and duplicates are removed, keeping the first copy.
 */
export function collectGeminiApiKeys(env: Record<string, string | undefined>): string[] {
  const listed = parseGeminiKeyList(env.GEMINI_API_KEYS);
  const primary = clean(env.GEMINI_API_KEY);
  const numbered = NUMBERED_GEMINI_KEY_SLOTS.flatMap((slot) => numberedGeminiKeys(env, slot));
  return dedupeTrimmed([...listed, primary, ...numbered]);
}

/** Use the explicit list when it has a key. Otherwise keep the legacy single key. */
export function resolveGeminiApiKeys(config: { geminiApiKey?: string; geminiApiKeys?: readonly string[] }): string[] {
  const listed = config.geminiApiKeys;
  if (listed && listed.some((key) => key.trim().length > 0)) return dedupeTrimmed([...listed]);
  const single = (config.geminiApiKey ?? "").trim();
  return single ? [single] : [];
}

export function parseModelList(value: string | undefined, fallback: string[]): string[] {
  const raw = clean(value);
  if (!raw) return [...fallback];
  const parsed = dedupeModels(raw.split(","));
  return parsed.length > 0 ? parsed : [...fallback];
}

function usableAccountId(value: string): boolean {
  return /^[A-Za-z0-9]{1,64}$/.test(value);
}

function usableBucketName(value: string): boolean {
  return value.length > 0 && value.length <= 63 && !/[\s/\\]/.test(value) && !value.includes("..");
}

/** All four required R2 variables must be set. A bad account id or bucket falls through. */
export function readR2Settings(env: Record<string, string | undefined>): R2Settings | null {
  const accountId = clean(env.R2_ACCOUNT_ID);
  const accessKeyId = clean(env.R2_ACCESS_KEY_ID);
  const secretAccessKey = clean(env.R2_SECRET_ACCESS_KEY);
  const bucket = clean(env.R2_BUCKET_NAME);
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  if (!usableAccountId(accountId) || !usableBucketName(bucket)) return null;
  let publicBaseUrl = clean(env.R2_PUBLIC_BASE_URL).replace(/\/+$/, "");
  if (publicBaseUrl && !/^https?:\/\/\S+$/i.test(publicBaseUrl)) publicBaseUrl = "";
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl };
}

export function resolveStorageProvider(env: Record<string, string | undefined>): StorageProviderName {
  if (readR2Settings(env)) return "r2";
  if (clean(env.BLOB_READ_WRITE_TOKEN)) return "vercel-blob";
  return "none";
}

export function healthBody(env: Record<string, string | undefined> = process.env): {
  ok: true;
  service: "tuidui";
  storage: StorageProviderName;
} {
  return { ok: true, service: "tuidui", storage: resolveStorageProvider(env) };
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
  const maxTokens = Number(clean(env.AI_MAX_OUTPUT_TOKENS) || "1024");
  const blobAccess = clean(env.BLOB_ACCESS).toLowerCase() === "private" ? "private" : "public";
  const blobToken = clean(env.BLOB_READ_WRITE_TOKEN);
  const r2 = readR2Settings(env);
  const morning = clean(env.MORNING_SUMMARY_DEFAULT) || "08:00";
  const liffId = clean(env.NEXT_PUBLIC_LIFF_ID) || clean(env.LIFF_ID);
  const geminiApiKeys = collectGeminiApiKeys(env);

  return {
    lineChannelSecret: clean(env.LINE_CHANNEL_SECRET),
    lineChannelAccessToken: clean(env.LINE_CHANNEL_ACCESS_TOKEN),
    databaseUrl:
      clean(env.DATABASE_URL) ||
      clean(env.POSTGRES_URL) ||
      clean(env.POSTGRES_PRISMA_URL) ||
      clean(env.POSTGRES_URL_NON_POOLING),
    blobToken,
    blobAccess,
    storage: r2 ? "r2" : blobToken ? "vercel-blob" : "none",
    r2,
    cronSecret: clean(env.CRON_SECRET),
    aiProvider,
    geminiApiKeys,
    geminiApiKey: geminiApiKeys[0] ?? "",
    openaiApiKey: clean(env.OPENAI_API_KEY),
    openrouterApiKey: clean(env.OPENROUTER_API_KEY),
    aiModel,
    aiSmartModel,
    aiFallbackModels: parseModelList(env.AI_FALLBACK_MODELS, DEFAULT_FALLBACK_MODELS),
    aiVisionModel: clean(env.AI_VISION_MODEL) || aiModel,
    aiMaxOutputTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, 4096) : 1024,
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

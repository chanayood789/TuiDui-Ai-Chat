import { loadConfig } from "@/src/config";
import { checkDatabaseConnection } from "@/src/db/postgres";
import { checkLineApi } from "@/src/ops/health";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const config = loadConfig();
  const aiConfigured = Boolean(config.geminiApiKeys.length || config.openaiApiKey || config.openrouterApiKey || config.groqApiKey || config.typhoonApiKey);
  const searchConfigured = Boolean(config.geminiApiKeys.length || config.tavilyApiKey || config.exaApiKey);
  const checks: Record<string, { ok: boolean; configured: boolean; detail?: string }> = {
    database: { ok: false, configured: Boolean(config.databaseUrl) },
    line: { ok: false, configured: Boolean(config.lineChannelSecret && config.lineChannelAccessToken) },
    cron: { ok: Boolean(config.cronSecret), configured: Boolean(config.cronSecret) },
    ai: { ok: aiConfigured, configured: aiConfigured, detail: [config.geminiApiKeys.length ? "Gemini" : "", config.groqApiKey ? "Groq" : "", config.typhoonApiKey ? "Typhoon" : "", config.openrouterApiKey ? "OpenRouter" : "", config.openaiApiKey ? "OpenAI" : ""].filter(Boolean).join(" / ") || "no_provider_configured" },
    search: { ok: searchConfigured, configured: searchConfigured, detail: "Google Search grounding / Tavily / Exa; RSS is an additional best-effort fallback" },
    backup: { ok: Boolean(config.backupEncryptionKey && config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName), configured: Boolean(config.backupEncryptionKey && config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName), detail: "สำรองข้อมูลเข้าที่เก็บ R2 แบบเข้ารหัสทุกวันจาก Cron เตือน" },
  };
  try {
    await checkDatabaseConnection(config.databaseUrl);
    checks.database.ok = true;
  } catch {
    checks.database.detail = "connection_failed";
  }
  const line = await checkLineApi(config.lineChannelAccessToken);
  checks.line.ok = line.ok && Boolean(config.lineChannelSecret);
  if (!config.lineChannelSecret) checks.line.detail = "missing_channel_secret";
  else if (line.status !== undefined && !line.ok) checks.line.detail = "http_" + line.status;
  const ok = checks.database.ok;
  const degraded = Object.entries(checks).some(([key, value]) => key !== "database" && !value.ok);
  return Response.json({
    ok,
    status: ok ? (degraded ? "degraded" : "healthy") : "unhealthy",
    service: "tuidui",
    checkedAt: new Date().toISOString(),
    checks,
  }, { status: ok ? 200 : 503 });
}

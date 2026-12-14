import { loadConfig } from "@/src/config";
import { checkDatabaseConnection } from "@/src/db/postgres";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const config = loadConfig();
  const aiConfigured = Boolean(config.geminiApiKeys.length || config.openaiApiKey || config.openrouterApiKey);
  const searchConfigured = Boolean(config.geminiApiKeys.length || config.tavilyApiKey || config.exaApiKey);
  const checks: Record<string, { ok: boolean; configured: boolean; detail?: string }> = {
    database: { ok: false, configured: Boolean(config.databaseUrl) },
    line: { ok: Boolean(config.lineChannelSecret && config.lineChannelAccessToken), configured: Boolean(config.lineChannelSecret && config.lineChannelAccessToken) },
    cron: { ok: Boolean(config.cronSecret), configured: Boolean(config.cronSecret) },
    ai: { ok: aiConfigured, configured: aiConfigured },
    search: { ok: searchConfigured, configured: searchConfigured, detail: "Google Search grounding / Tavily / Exa; RSS is an additional best-effort fallback" },
    backup: { ok: false, configured: false, detail: "ยังไม่ได้ตั้งค่าปลายทางสำรองข้อมูลอัตโนมัติ" },
  };
  try {
    await checkDatabaseConnection(config.databaseUrl);
    checks.database.ok = true;
  } catch (error) {
    checks.database.detail = error instanceof Error ? error.message.slice(0, 160) : "database probe failed";
  }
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

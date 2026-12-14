import { loadConfig } from "@/src/config";
import { checkDatabaseConnection } from "@/src/db/postgres";
import { isMonitorSessionValid } from "@/src/http/monitor-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!isMonitorSessionValid(request)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const config = loadConfig();
  const checks: Record<string, "ok" | "error" | "not_configured"> = {
    database: config.databaseUrl ? "error" : "not_configured",
    line: config.lineChannelSecret && config.lineChannelAccessToken ? "ok" : "not_configured",
    ai: config.geminiApiKeys.length || config.openaiApiKey || config.openrouterApiKey ? "ok" : "not_configured",
    files: config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName ? "ok" : "not_configured",
    cron: config.cronSecret ? "ok" : "not_configured",
  };
  if (config.databaseUrl) {
    try {
      await checkDatabaseConnection(config.databaseUrl);
      checks.database = "ok";
    } catch (error) {
      console.error("monitor database check failed", error instanceof Error ? error.message : error);
    }
  }
  const healthy = Object.values(checks).every((value) => value === "ok" || value === "not_configured");
  return Response.json({
    ok: healthy && checks.database === "ok",
    checkedAt: new Date().toISOString(),
    service: "tuidui",
    environment: process.env.VERCEL_ENV ?? "unknown",
    region: process.env.VERCEL_REGION ?? "unknown",
    checks,
    note: "This dashboard checks application liveness, PostgreSQL connectivity, and configuration presence. It does not read Vercel runtime error clusters, provider quotas, or external cron execution history.",
  }, { headers: { "Cache-Control": "no-store" } });
}

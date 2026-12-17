import { loadConfig } from "@/src/config";
import { isAuthorizedMonitoring } from "@/src/ops/auth";
import { checkDatabaseConnection } from "@/src/db/postgres";
import { getBotDeps } from "@/src/http/deps";
import { readAiProviderSummary, readLineApiSummary, readOpsEvents, readOpsSummary } from "@/src/ops/monitor";
import { getCronFreshness } from "@/src/ops/freshness";
import { checkLineApi } from "@/src/ops/health";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const config = loadConfig();
  if (!isAuthorizedMonitoring(request.headers.get("authorization"), config.monitoringPassword)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const deps = getBotDeps();
    await deps.repo.ensureSchema();
    const [summary, events, line, aiProviders, lineRequests] = await Promise.all([
      readOpsSummary(),
      readOpsEvents(50),
      checkLineApi(config.lineChannelAccessToken),
      readAiProviderSummary(),
      readLineApiSummary(),
    ]);
    const database = await checkDatabaseConnection(config.databaseUrl).then(() => "ok" as const).catch(() => "failed" as const);
    const cronWatchdog = getCronFreshness(summary.lastCron?.createdAt ?? null);
    // External uptime checks must see LINE outages as unhealthy, not a misleading HTTP 200.
    const lineApiHealthy = Boolean(line.configured && line.ok && config.lineChannelSecret);
    const ok = database === "ok" && lineApiHealthy;
    return Response.json({
      ok,
      checkedAt: new Date().toISOString(),
      health: {
        database,
        lineConfigured: Boolean(config.lineChannelSecret && line.configured),
        lineApi: line.ok && config.lineChannelSecret ? "ok" : "failed",
        aiProvider: config.aiProvider,
        searchSources: { googleGrounding: Boolean(config.geminiApiKeys.length), tavily: Boolean(config.tavilyApiKey), exa: Boolean(config.exaApiKey), rssFallback: true },
        aiConfigured: deps.ai.enabled,
        searchConfigured: Boolean(config.geminiApiKeys.length || config.tavilyApiKey || config.exaApiKey),
        backupConfigured: Boolean(config.backupEncryptionKey && config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName),
        cronWatchdog,
      },
      summary: { ...summary, cronWatchdog },
      aiProviders,
      lineRequests,
      events,
    }, { status: ok ? 200 : 503 });
  } catch (error) {
    console.error("ops dashboard unavailable", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "ops_unavailable" }, { status: 503 });
  }
}

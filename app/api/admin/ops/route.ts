import { loadConfig } from "@/src/config";
import { isAuthorizedCron } from "@/src/cron/auth";
import { checkDatabaseConnection } from "@/src/db/postgres";
import { getBotDeps } from "@/src/http/deps";
import { readOpsEvents, readOpsSummary } from "@/src/ops/monitor";
import { checkLineApi } from "@/src/ops/health";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const config = loadConfig();
  if (!isAuthorizedCron({
    authorization: request.headers.get("authorization"),
    cronSecretHeader: request.headers.get("x-cron-secret"),
    cronSecret: config.cronSecret,
  })) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const deps = getBotDeps();
    await deps.repo.ensureSchema();
    const [summary, events, line] = await Promise.all([
      readOpsSummary(),
      readOpsEvents(50),
      checkLineApi(config.lineChannelAccessToken),
    ]);
    const database = await checkDatabaseConnection(config.databaseUrl).then(() => "ok" as const).catch(() => "failed" as const);
    return Response.json({
      ok: database === "ok",
      checkedAt: new Date().toISOString(),
      health: {
        database,
        lineConfigured: Boolean(config.lineChannelSecret && line.configured),
        lineApi: line.ok && config.lineChannelSecret ? "ok" : "failed",\n        aiProvider: config.aiProvider,\n        searchSources: { googleGrounding: Boolean(config.geminiApiKeys.length), tavily: Boolean(config.tavilyApiKey), exa: Boolean(config.exaApiKey), rssFallback: true },
        aiConfigured: deps.ai.enabled,
        searchConfigured: Boolean(config.geminiApiKeys.length || config.tavilyApiKey || config.exaApiKey),
        backupConfigured: Boolean(config.backupEncryptionKey && config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName),
      },
      summary,
      events,
    }, { status: database === "ok" ? 200 : 503 });
  } catch (error) {
    console.error("ops dashboard unavailable", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "ops_unavailable" }, { status: 503 });
  }
}

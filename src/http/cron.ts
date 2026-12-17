import type { BotDeps } from "@/src/bot/types";
import { isAuthorizedCron } from "@/src/cron/auth";
import { runMorningSummaries } from "@/src/cron/morning";
import { runDueReminders } from "@/src/reminders/engine";
import { executeScheduledReminderAction } from "@/src/reminders/actions";
import { recordOpsEvent } from "@/src/ops/monitor";
import { runDailyDatabaseBackup } from "@/src/ops/backup";
import { runDatabaseRetentionCleanup } from "@/src/ops/retention";

export async function handleCronRequest(input: {
  authorization: string | null;
  cronSecretHeader: string | null;
  kind: "reminders" | "morning";
  deps: BotDeps;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (
    !isAuthorizedCron({
      authorization: input.authorization,
      cronSecretHeader: input.cronSecretHeader,
      cronSecret: input.deps.config.cronSecret,
    })
  ) {
    return { status: 401, body: { ok: false, error: "unauthorized" } };
  }

  const startedAt = Date.now();
  try {
    const now = input.deps.now();
    const result =
      input.kind === "reminders"
        ? await runDueReminders({
            repo: input.deps.repo,
            line: input.deps.line,
            now,
            executeAction: async (action, lineUserId) => executeScheduledReminderAction(
              action,
              input.deps.ai,
              await input.deps.repo.recentMessages(lineUserId, 16),
            ),
          })
        : await runMorningSummaries({ repo: input.deps.repo, line: input.deps.line, now });
    let backup: { status: string; reason?: string; pathname?: string; bytes?: number; pruned?: number } | null = null;
    let retention: {
      status: "cleaned" | "skipped" | "failed";
      processedEvents: number;
      reminderDeliveries: number;
      backupRuns: number;
      reason?: string;
    } | null = null;
    if (input.kind === "reminders") {
      try {
        backup = await runDailyDatabaseBackup(input.deps.config, now);
      } catch (backupError) {
        backup = { status: "failed" };
        console.error("daily database backup failed", backupError instanceof Error ? backupError.message : backupError);
      }
      try {
        retention = await runDatabaseRetentionCleanup(input.deps.config.databaseUrl);
      } catch (retentionError) {
        retention = { status: "failed", processedEvents: 0, reminderDeliveries: 0, backupRuns: 0 };
        await recordOpsEvent({
          kind: "db:retention",
          status: "failed",
          details: { errorType: "cleanup_failed" },
        });
        console.error("database retention cleanup failed", retentionError instanceof Error ? retentionError.message : retentionError);
      }
    }
    const ok = result.failed === 0 && backup?.status !== "failed" && retention?.status !== "failed";
    await recordOpsEvent({
      kind: `cron:${input.kind}`,
      status: ok ? "ok" : "degraded",
      details: { ...result, ...(backup ? { backup } : {}), ...(retention ? { retention } : {}), durationMs: Date.now() - startedAt },
    });
    return {
      status: ok ? 200 : 503,
      body: { ok, ...result, ...(backup ? { backup } : {}), ...(retention ? { retention } : {}), durationMs: Date.now() - startedAt },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown cron failure";
    await recordOpsEvent({
      kind: `cron:${input.kind}`,
      status: "failed",
      details: { error: message.slice(0, 300), durationMs: Date.now() - startedAt },
    });
    console.error("cron execution failed", input.kind, message);
    return {
      status: 503,
      body: { ok: false, error: "cron_execution_failed", durationMs: Date.now() - startedAt },
    };
  }
}

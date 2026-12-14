import type { BotDeps } from "@/src/bot/types";
import { isAuthorizedCron } from "@/src/cron/auth";
import { runMorningSummaries } from "@/src/cron/morning";
import { runDueReminders } from "@/src/reminders/engine";
import { executeScheduledReminderAction } from "@/src/reminders/actions";
import { recordOpsEvent } from "@/src/ops/monitor";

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
            executeAction: (action) => executeScheduledReminderAction(action, input.deps.ai),
          })
        : await runMorningSummaries({ repo: input.deps.repo, line: input.deps.line, now });
    const ok = result.failed === 0;
    await recordOpsEvent({
      kind: `cron:${input.kind}`,
      status: ok ? "ok" : "degraded",
      details: { ...result, durationMs: Date.now() - startedAt },
    });
    return {
      status: ok ? 200 : 503,
      body: { ok, ...result, durationMs: Date.now() - startedAt },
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

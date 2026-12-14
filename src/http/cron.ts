import type { BotDeps } from "@/src/bot/types";
import { isAuthorizedCron } from "@/src/cron/auth";
import { runMorningSummaries } from "@/src/cron/morning";
import { runDueReminders } from "@/src/reminders/engine";
import { executeScheduledReminderAction } from "@/src/reminders/actions";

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
  const now = input.deps.now();
  const result =
    input.kind === "reminders"
      ? await runDueReminders({ repo: input.deps.repo, line: input.deps.line, now, executeAction: (action) => executeScheduledReminderAction(action, input.deps.ai) })
      : await runMorningSummaries({ repo: input.deps.repo, line: input.deps.line, now });
  const ok = result.failed === 0;
  return {
    status: ok ? 200 : 503,
    body: { ok, sent: result.sent, skipped: result.skipped, failed: result.failed },
  };
}

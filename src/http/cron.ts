import type { BotDeps } from "@/src/bot/types";
import { isAuthorizedCron } from "@/src/cron/auth";
import { runMorningSummaries } from "@/src/cron/morning";
import { runDueReminders } from "@/src/reminders/engine";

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
      ? await runDueReminders({ repo: input.deps.repo, line: input.deps.line, now })
      : await runMorningSummaries({ repo: input.deps.repo, line: input.deps.line, now });
  return { status: 200, body: { ok: true, sent: result.sent, skipped: result.skipped } };
}

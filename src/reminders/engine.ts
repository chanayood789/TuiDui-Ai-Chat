import type { Repository } from "@/src/db/repository";
import type { ReminderPatch, ReminderRecord } from "@/src/db/types";
import { advanceRecurrence, nextRegularAfter, type ScheduleRule } from "@/src/reminders/schedule";
import { reminderNotice, textMessage } from "@/src/line/messages";
import type { ScheduledReminderAction } from "@/src/db/types";
import type { LineGateway } from "@/src/line/types";

export const SNOOZE_MS = 60 * 60 * 1000;
export const URGENT_REPING_MS = 15 * 60 * 1000;
export const URGENT_FOLLOWUPS = 3;

export function deliveryKey(reminder: ReminderRecord): string {
  return `${reminder.id}@${reminder.nextFireAt?.toISOString() ?? "none"}`;
}

function ruleOf(reminder: ReminderRecord): ScheduleRule | null {
  if (!reminder.recurrence) return null;
  return {
    recurrence: reminder.recurrence,
    hour: reminder.hour,
    minute: reminder.minute,
    weekday: reminder.weekday,
    dayOfMonth: reminder.dayOfMonth,
  };
}

export function snapshot(reminder: ReminderRecord): ReminderPatch {
  return {
    text: reminder.text,
    action: reminder.action ?? null,
    nextFireAt: reminder.nextFireAt,
    recurrence: reminder.recurrence,
    hour: reminder.hour,
    minute: reminder.minute,
    weekday: reminder.weekday,
    dayOfMonth: reminder.dayOfMonth,
    urgent: reminder.urgent,
    snoozed: reminder.snoozed,
    urgentRepings: reminder.urgentRepings,
    status: reminder.status,
    lastFiredAt: reminder.lastFiredAt,
  };
}

export function afterFire(reminder: ReminderRecord, now: Date): ReminderPatch {
  const base: ReminderPatch = { lastFiredAt: now };
  const rule = ruleOf(reminder);
  if (reminder.snoozed) {
    if (rule && reminder.recurrence) {
      return { ...base, snoozed: false, urgentRepings: 0, nextFireAt: nextRegularAfter(rule, now), status: "active" };
    }
    return { ...base, snoozed: false, nextFireAt: null, status: "active" };
  }
  if (rule && reminder.recurrence && reminder.nextFireAt) {
    return {
      ...base,
      snoozed: false,
      urgentRepings: 0,
      nextFireAt: advanceRecurrence(rule, reminder.nextFireAt, now),
      status: "active",
    };
  }
  if (reminder.urgent && reminder.urgentRepings < URGENT_FOLLOWUPS) {
    return {
      ...base,
      snoozed: false,
      urgentRepings: reminder.urgentRepings + 1,
      nextFireAt: new Date(now.getTime() + URGENT_REPING_MS),
      status: "active",
    };
  }
  return { ...base, snoozed: false, nextFireAt: null, status: "active" };
}

export async function runDueReminders(input: {
  repo: Repository;
  line: LineGateway;
  now: Date;
  executeAction?: (action: ScheduledReminderAction) => Promise<string>;
}): Promise<{ sent: number; skipped: number; failed: number }> {
  const due = await input.repo.listDueReminders(input.now);
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const reminder of due) {
    const key = deliveryKey(reminder);
    const claimed = await input.repo.claimDelivery(key, reminder.id);
    if (!claimed) {
      skipped += 1;
      continue;
    }
    const previous = snapshot(reminder);
    try {
      const notice = reminder.action
        ? textMessage(await (input.executeAction
            ? input.executeAction(reminder.action)
            : Promise.reject(new Error("Scheduled action executor is unavailable"))))
        : reminderNotice(reminder, input.now);
      const next = afterFire(reminder, input.now);
      await input.repo.updateReminder(reminder.id, next);
      await input.line.push(reminder.lineUserId, [notice]);
      sent += 1;
    } catch (error) {
      failed += 1;
      await input.repo.updateReminder(reminder.id, previous);
      await input.repo.releaseDelivery(key);
      console.error("reminder push failed", reminder.id, error instanceof Error ? error.message : error);
    }
  }
  return { sent, skipped, failed };
}

export type ReminderActionResult =
  | { ok: true; kind: "done"; recurring: boolean; reminder: ReminderRecord }
  | { ok: true; kind: "snoozed"; reminder: ReminderRecord }
  | { ok: false; reason: "missing" | "forbidden" | "closed" };

async function loadOwned(repo: Repository, id: string, lineUserId: string): Promise<ReminderRecord | ReminderActionResult> {
  const reminder = await repo.getReminder(id);
  if (!reminder || reminder.lineUserId !== lineUserId) return { ok: false, reason: "missing" };
  if (reminder.status !== "active") return { ok: false, reason: "closed" };
  return reminder;
}

export async function markDone(repo: Repository, id: string, lineUserId: string, now: Date): Promise<ReminderActionResult> {
  const loaded = await loadOwned(repo, id, lineUserId);
  if (!("id" in loaded)) return loaded;
  if (loaded.recurrence) {
    const rule = ruleOf(loaded);
    const patch: ReminderPatch = loaded.snoozed && rule
      ? { snoozed: false, urgentRepings: 0, nextFireAt: nextRegularAfter(rule, now) }
      : { snoozed: false };
    const reminder = await repo.updateReminder(loaded.id, patch);
    if (!reminder) return { ok: false, reason: "missing" };
    return { ok: true, kind: "done", recurring: true, reminder };
  }
  const reminder = await repo.updateReminder(loaded.id, { status: "done", nextFireAt: null, snoozed: false });
  if (!reminder) return { ok: false, reason: "missing" };
  return { ok: true, kind: "done", recurring: false, reminder };
}

export async function snoozeReminder(repo: Repository, id: string, lineUserId: string, now: Date): Promise<ReminderActionResult> {
  const loaded = await loadOwned(repo, id, lineUserId);
  if (!("id" in loaded)) return loaded;
  const reminder = await repo.updateReminder(loaded.id, {
    snoozed: true,
    status: "active",
    urgentRepings: 0,
    nextFireAt: new Date(now.getTime() + SNOOZE_MS),
  });
  if (!reminder) return { ok: false, reason: "missing" };
  return { ok: true, kind: "snoozed", reminder };
}

export async function latestAckable(repo: Repository, lineUserId: string, now: Date): Promise<ReminderRecord | null> {
  const reminders = await repo.listReminders(lineUserId);
  const windowStart = now.getTime() - 24 * 60 * 60 * 1000;
  const candidates = reminders.filter((reminder) => {
    if (!reminder.lastFiredAt) return false;
    return reminder.lastFiredAt.getTime() >= windowStart;
  });
  candidates.sort((a, b) => (b.lastFiredAt?.getTime() ?? 0) - (a.lastFiredAt?.getTime() ?? 0));
  return candidates[0] ?? null;
}

import { createHash } from "node:crypto";
import type { Repository } from "@/src/db/repository";
import type { ReminderPatch, ReminderRecord } from "@/src/db/types";
import { advanceRecurrence, nextRegularAfter, type ScheduleRule } from "@/src/reminders/schedule";
import { reminderNotice, textMessage } from "@/src/line/messages";
import type { ScheduledReminderAction } from "@/src/db/types";
import type { LineGateway, LineMessage } from "@/src/line/types";

export const SNOOZE_MS = 60 * 60 * 1000;
export const URGENT_REPING_MS = 15 * 60 * 1000;
export const URGENT_FOLLOWUPS = 3;
export const ACTION_MAX_ATTEMPTS = 5;
export const ACTION_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000] as const;

export function deliveryKey(reminder: ReminderRecord): string {
  return `${reminder.id}@${reminder.nextFireAt?.toISOString() ?? "none"}`;
}

/** Stable UUID for LINE push retry keys. */
export function deliveryRetryKey(key: string): string {
  const chars = createHash("sha256").update(key).digest("hex").slice(0, 32).split("");
  chars[12] = "5";
  chars[16] = ((Number.parseInt(chars[16]!, 16) & 0x3) | 0x8).toString(16);
  const hex = chars.join("");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

async function pushReminder(line: LineGateway, to: string, messages: LineMessage[], key: string): Promise<void> {
  if (line.pushWithRetryKey) {
    await line.pushWithRetryKey(to, messages, deliveryRetryKey(key));
    return;
  }
  await line.push(to, messages);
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
    actionAttempts: reminder.actionAttempts ?? 0,
    actionLastError: reminder.actionLastError ?? null,
    actionResult: reminder.actionResult ?? null,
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
  executeAction?: (action: ScheduledReminderAction, lineUserId: string) => Promise<string>;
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
    let notice: LineMessage;
    let actionResult: string | null = null;
    if (reminder.action) {
      try {
        const verifiedResult: string = reminder.actionResult ?? await (input.executeAction
          ? input.executeAction(reminder.action, reminder.lineUserId)
          : Promise.reject(new Error("Scheduled action executor is unavailable")));
        actionResult = verifiedResult;
        await input.repo.updateReminder(reminder.id, { actionResult: verifiedResult, actionLastError: null });
        notice = textMessage(verifiedResult);
      } catch (error) {
        const attempts = (reminder.actionAttempts ?? 0) + 1;
        const terminal = attempts >= ACTION_MAX_ATTEMPTS;
        const retryDelay = ACTION_RETRY_DELAYS_MS[Math.min(attempts - 1, ACTION_RETRY_DELAYS_MS.length - 1)]!;
        const message = error instanceof Error ? error.message : String(error);
        await input.repo.updateReminder(reminder.id, {
          actionAttempts: attempts,
          actionLastError: message.slice(0, 500),
          actionResult: null,
          nextFireAt: terminal ? null : new Date(input.now.getTime() + retryDelay),
          status: terminal ? "done" : "active",
        });
        failed += 1;
        if (terminal) {
          try {
            await input.line.push(reminder.lineUserId, [textMessage(
              "ขออภัยครับ ผมลองค้นหางานที่ตั้งเวลาไว้อย่างปลอดภัยครบ 5 ครั้งแล้ว แต่ยังยืนยันผลลัพธ์ไม่ได้ จึงหยุดลองอัตโนมัติเพื่อไม่ให้เรียก AI ซ้ำไม่สิ้นสุดครับ"
            )]);
            sent += 1;
          } catch (pushError) {
            console.error("scheduled action final notice failed", reminder.id, pushError instanceof Error ? pushError.message : pushError);
          }
        } else {
          await input.repo.releaseDelivery(key);
        }
        console.error("scheduled action attempt failed", reminder.id, attempts, message);
        continue;
      }
    } else {
      notice = reminderNotice(reminder, input.now);
    }

    try {
      // Send first with a stable LINE retry key. Advance only after LINE accepts the push.
      await pushReminder(input.line, reminder.lineUserId, [notice], key);
      const next = afterFire(reminder, input.now);
      await input.repo.updateReminder(reminder.id, {
        ...next,
        actionAttempts: 0,
        actionLastError: null,
        actionResult: null,
      });
      sent += 1;
    } catch (error) {
      failed += 1;
      await input.repo.updateReminder(reminder.id, {
        ...previous,
        ...(reminder.action && actionResult ? { actionResult, actionLastError: null } : {}),
      });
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

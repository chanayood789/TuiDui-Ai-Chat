import type { ReminderRecord } from "@/src/db/types";
import { dateKeyWeekday, formatBkkDateKey } from "@/src/time/bangkok";

export function reminderOccursOn(reminder: ReminderRecord, dateKey: string): boolean {
  if (reminder.status !== "active") return false;
  if (reminder.snoozed) {
    return reminder.nextFireAt != null && formatBkkDateKey(reminder.nextFireAt) === dateKey;
  }
  if (reminder.recurrence === "daily") return true;
  if (reminder.recurrence === "weekly") {
    if (reminder.weekday === dateKeyWeekday(dateKey)) return true;
    return reminder.nextFireAt != null && formatBkkDateKey(reminder.nextFireAt) === dateKey;
  }
  if (reminder.recurrence === "monthly") {
    const day = Number(dateKey.slice(8, 10));
    if (reminder.dayOfMonth === day) return true;
    return reminder.nextFireAt != null && formatBkkDateKey(reminder.nextFireAt) === dateKey;
  }
  return reminder.nextFireAt != null && formatBkkDateKey(reminder.nextFireAt) === dateKey;
}

export function todayKey(now: Date): string {
  return formatBkkDateKey(now);
}

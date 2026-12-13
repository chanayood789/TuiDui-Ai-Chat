import type { ReminderRecord } from "@/src/db/types";
import { WEEKDAY_TH, formatBkk, formatHm } from "@/src/time/bangkok";

export function describeReminder(reminder: Pick<
  ReminderRecord,
  "recurrence" | "hour" | "minute" | "weekday" | "dayOfMonth" | "nextFireAt" | "snoozed" | "urgent" | "status"
>): string {
  const clock = `${formatHm(reminder.hour, reminder.minute)} น.`;
  if (reminder.snoozed && reminder.nextFireAt) return `เลื่อนไว้ ${formatBkk(reminder.nextFireAt)}`;
  if (reminder.recurrence === "daily") return `ทุกวัน ${clock}`;
  if (reminder.recurrence === "weekly") return `ทุกวัน${WEEKDAY_TH[reminder.weekday ?? 0]} ${clock}`;
  if (reminder.recurrence === "monthly") return `ทุกวันที่ ${reminder.dayOfMonth ?? "-"} ${clock}`;
  if (reminder.nextFireAt) return formatBkk(reminder.nextFireAt);
  if (reminder.status === "active") return "รอการยืนยัน";
  return clock;
}

export function formatReminderList(reminders: ReminderRecord[]): string {
  if (reminders.length === 0) return "ยังไม่มีเตือนที่เปิดอยู่ครับ";
  const lines = reminders.slice(0, 15).map((reminder, index) => {
    const flag = reminder.urgent ? "ด่วน " : "";
    return `${index + 1}. ${flag}${reminder.text}\n   ${describeReminder(reminder)}`;
  });
  const extra = reminders.length > 15 ? `\n…และอีก ${reminders.length - 15} รายการ` : "";
  return `รายการเตือนครับ\n${lines.join("\n")}${extra}`;
}

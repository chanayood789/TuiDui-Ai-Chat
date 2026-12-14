import type { AssetRecord, ReminderRecord } from "@/src/db/types";
import type { Repository } from "@/src/db/repository";
import { textMessage } from "@/src/line/messages";
import type { LineGateway } from "@/src/line/types";
import { WEEKDAY_TH, bkkMinutesOfDay, bkkParts, formatBkkDateKey, formatHm, parseHm } from "@/src/time/bangkok";

export function buildMorningSummary(now: Date, reminders: ReminderRecord[], assets: AssetRecord[]): string {
  const today = formatBkkDateKey(now);
  const parts = bkkParts(now);
  const todayItems = reminders.filter((reminder) => reminder.nextFireAt && formatBkkDateKey(reminder.nextFireAt) === today);
  const urgent = reminders.filter((reminder) => reminder.urgent && !todayItems.some((item) => item.id === reminder.id));
  const lines = [
    `สวัสดีตอนเช้าครับ`,
    `วัน${WEEKDAY_TH[parts.weekday]} ${String(parts.day).padStart(2, "0")}/${String(parts.month).padStart(2, "0")}/${parts.year}`,
    "",
    "เตือนวันนี้:",
  ];
  if (todayItems.length === 0) lines.push("- วันนี้ยังไม่มีเตือนครับ");
  else {
    for (const reminder of todayItems.slice(0, 8)) {
      lines.push(`- ${formatHm(reminder.hour, reminder.minute)} ${reminder.urgent ? "ด่วน " : ""}${reminder.text}`);
    }
  }
  if (urgent.length > 0) {
    lines.push("", "เรื่องด่วนที่ยังค้าง:");
    for (const reminder of urgent.slice(0, 5)) lines.push(`- ${reminder.text}`);
  }
  const recent = assets.slice(0, 3);
  if (recent.length > 0) {
    lines.push("", "ของที่เพิ่งเก็บไว้:");
    for (const asset of recent) {
      const title = (asset.title || asset.summary || asset.filename || "รายการ").replace(/\s+/g, " ").slice(0, 80);
      lines.push(`- ${title}`);
    }
  }
  lines.push("", "เปลี่ยนเวลาได้ด้วย \"ตั้งสรุปเช้าเป็น 07:30\" นะครับ");
  return lines.join("\n");
}

export async function runMorningSummaries(input: {
  repo: Repository;
  line: LineGateway;
  now: Date;
}): Promise<{ sent: number; skipped: number; failed: number }> {
  const date = formatBkkDateKey(input.now);
  const minutes = bkkMinutesOfDay(input.now);
  const users = await input.repo.listMorningUsers();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const user of users) {
    const time = parseHm(user.morningSummaryTime);
    if (!time || minutes < time.hour * 60 + time.minute) {
      skipped += 1;
      continue;
    }
    const claimed = await input.repo.claimMorningSummary(user.lineUserId, date);
    if (!claimed) {
      skipped += 1;
      continue;
    }
    try {
      const reminders = await input.repo.listReminders(user.lineUserId);
      const assets = await input.repo.listAssets(user.lineUserId);
      await input.line.push(user.lineUserId, [textMessage(buildMorningSummary(input.now, reminders, assets))]);
      sent += 1;
    } catch (error) {
      failed += 1;
      await input.repo.releaseMorningSummary(user.lineUserId, date);
      console.error("morning summary failed", user.lineUserId, error instanceof Error ? error.message : error);
    }
  }
  return { sent, skipped, failed };
}

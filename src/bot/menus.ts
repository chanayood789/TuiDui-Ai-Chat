import { appLinkCard } from "@/src/bot/app-link";
import type { BotDeps } from "@/src/bot/types";
import { aiModeLabel, helpText, toneLabel } from "@/src/bot/persona";
import { textMessage } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";
import { describeReminder } from "@/src/reminders/format";
import { reminderOccursOn } from "@/src/reminders/match";
import { formatBkkDateKey, formatThaiDay } from "@/src/time/bangkok";

function withCard(text: LineMessage, card: LineMessage | null): LineMessage[] {
  return card ? [text, card] : [text];
}

export async function replyReminderMenu(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const text = textMessage(
    [
      "ตั้งเตือนได้เลยครับ พิมพ์มาได้ตามธรรมชาติ",
      "• เตือนฉันพรุ่งนี้เช้าไปหาหมอ",
      "• ทุกวันที่ 25 จ่ายค่าบัตร",
      "• เตือนด่วน 2 ทุ่มกินยา",
      "• ส่งรูปนัดมาได้ ตุ๋ยดุ้ยจะช่วยอ่านให้",
      "หรือเปิดแอปเพื่อเลือกวัน เวลา และเตือนซ้ำ",
    ].join("\n"),
    [
      { label: "ดูวันนี้", text: "เปิดหน้าวันนี้" },
      { label: "วิธีใช้", text: "วิธีใช้" },
    ],
  );
  const card = appLinkCard(deps, userId, {
    tab: "today",
    altText: "เปิดแอปเพื่อตั้งเตือน",
    title: "ตั้งเตือนในแอป",
    body: "เลือกวัน เวลา เตือนซ้ำ และโหมดด่วนได้จากหน้าวันนี้",
    label: "เปิดหน้าวันนี้",
  });
  return withCard(text, card);
}

export async function replySearchMenu(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const text = textMessage(
    [
      "ค้นหาข้อมูลสดจากเน็ตได้เลยครับ",
      "ลองพิมพ์ เช่น",
      "• ข่าววันนี้",
      "• ราคาทอง",
      "• อากาศวันนี้",
      "• ผลบอล",
      "• อัตราแลกเปลี่ยน",
      "ตุ๋ยดุ้ยจะแนบแหล่งอ้างอิง 1-2 แหล่งให้ท้ายคำตอบ",
    ].join("\n"),
    [
      { label: "ข่าววันนี้", text: "ข่าววันนี้" },
      { label: "อากาศ", text: "อากาศวันนี้" },
      { label: "ราคาทอง", text: "ราคาทองวันนี้" },
    ],
  );
  const card = appLinkCard(deps, userId, {
    altText: "เปิดแอปตุ๋ยดุ้ย",
    title: "ค้นจากแชทได้เลย",
    body: "พิมพ์คำถามสดๆ ในแชท หรือเปิดแอปเพื่อดูโน้ตกับเตือน",
    label: "เปิดแอป",
  });
  return withCard(text, card);
}

export async function replyProMenu(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const text = textMessage(
    [
      "โหมดคิดลึกใช้ Gemini 4 Hydrogen ครับ",
      "ขึ้นต้นข้อความด้วย /pro /deep /hydrogen หรือ คิดลึก:",
      "เหมาะกับวิเคราะห์ เปรียบเทียบ คำนวณ โค้ด หรือเอกสารที่ต้องละเอียด",
      "ตัวอย่าง: /pro ช่วยเปรียบเทียบข้อดีข้อเสียแบบสั้นๆ",
      "ถ้าโควต้าเต็ม ตุ๋ยดุ้ยจะสลับไปโมเดลถัดไปให้อัตโนมัติ",
    ].join("\n"),
    [{ label: "ตัวอย่างคิดลึก", text: "/pro ช่วยเปรียบเทียบข้อดีข้อเสียแบบสั้นๆ" }],
  );
  const card = appLinkCard(deps, userId, {
    tab: "settings",
    altText: "ตั้งค่าโหมด AI",
    title: "เลือกโหมด AI",
    body: "ตั้งเป็นอัตโนมัติ เร็ว หรือคิดลึกได้ในหน้าตั้งค่า",
    label: "เปิดตั้งค่า",
  });
  return withCard(text, card);
}

export async function replyToday(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const now = deps.now();
  const key = formatBkkDateKey(now);
  const reminders = await deps.repo.listReminders(userId);
  const today = reminders.filter((reminder) => reminderOccursOn(reminder, key));
  const lines = today.slice(0, 5).map((reminder, index) => `${index + 1}. ${reminder.text} — ${describeReminder(reminder)}`);
  const body = lines.length ? lines.join("\n") : "ยังไม่มีเตือนสำหรับวันนี้ครับ";
  const text = textMessage(`${formatThaiDay(now)}\n${body}`);
  const card = appLinkCard(deps, userId, {
    tab: "today",
    altText: "เปิดหน้าวันนี้",
    title: "หน้าวันนี้",
    body: lines.length ? `มี ${today.length} รายการ เปิดแอปเพื่อติ๊กเสร็จหรือเลื่อนได้` : "เปิดแอปเพื่อตั้งเตือนแรกของวันนี้",
    label: "เปิดหน้าวันนี้",
  });
  return withCard(text, card);
}

export async function replyVault(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const [memories, assets] = await Promise.all([deps.repo.listMemories(userId), deps.repo.listAssets(userId)]);
  const notes = assets.filter((asset) => asset.kind === "note").length;
  const images = assets.filter((asset) => asset.kind === "image").length;
  const files = assets.filter((asset) => asset.kind === "file").length;
  const text = textMessage(
    `คลังของตุ๋ยดุ้ยครับ\nความจำ ${memories.length} · โน้ต ${notes} · รูป ${images} · ไฟล์ ${files}`,
  );
  const card = appLinkCard(deps, userId, {
    tab: "vault",
    altText: "เปิดคลังโน้ต",
    title: "คลังโน้ตและไฟล์",
    body: "ค้นหา ความจำ รูป และ PDF ได้ในแอป",
    label: "เปิดคลังโน้ต",
  });
  return withCard(text, card);
}

export async function replySettings(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const morning = user.morningSummaryEnabled ? `เปิด ${user.morningSummaryTime} น.` : "ปิด";
  const text = textMessage(
    [
      "ตั้งค่าตอนนี้ครับ",
      `ชื่อเล่น: ${user.nickname?.trim() || "ยังไม่ตั้ง"}`,
      `สไตล์: ${toneLabel(user.tone)}`,
      `สรุปเช้า: ${morning}`,
      `โหมด AI: ${aiModeLabel(user.aiMode)}`,
      `ค้นหาเน็ต: ${user.webSearchEnabled ? "เปิด" : "ปิด"}`,
    ].join("\n"),
  );
  const card = appLinkCard(deps, userId, {
    tab: "settings",
    altText: "เปิดตั้งค่า",
    title: "ตั้งค่าตุ๋ยดุ้ย",
    body: "เปลี่ยนชื่อเล่น สไตล์การคุย สรุปเช้า โหมด AI และการค้นเน็ต",
    label: "เปิดตั้งค่า",
  });
  return withCard(text, card);
}

export async function replyHelp(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const text = textMessage(helpText(), [
    { label: "ตั้งเตือน", text: "ตั้งเตือน" },
    { label: "ค้นหา", text: "ค้นหา" },
    { label: "วันนี้", text: "เปิดหน้าวันนี้" },
    { label: "ตั้งค่า", text: "ตั้งค่า" },
  ]);
  const card = appLinkCard(deps, userId, {
    altText: "เปิดแอปตุ๋ยดุ้ย",
    title: "เปิดแอปตุ๋ยดุ้ย",
    body: "ดูวันนี้ คลังโน้ต และตั้งค่าได้จากมือถือ",
    label: "เปิดแอป",
  });
  return withCard(text, card);
}

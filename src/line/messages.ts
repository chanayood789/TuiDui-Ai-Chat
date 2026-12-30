import type { ReminderRecord } from "@/src/db/types";
import type {
  LineFlexButton,
  LineFlexComponent,
  LineFlexMessage,
  LineFlexText,
  LineMessage,
  LinePostbackAction,
  LineTextMessage,
} from "@/src/line/types";
import { classifyReminderUrgency } from "@/src/reminders/tone";
import { addBkkDays, bkkParts, formatBkk, formatBkkDateKey, formatHm } from "@/src/time/bangkok";

export function textWithPostbacks(
  text: string,
  actions: Array<{ label: string; data: string; displayText: string }>,
): LineTextMessage {
  const trimmed = text.trim().slice(0, 4900);
  return {
    type: "text",
    text: trimmed || "ครับ",
    quickReply: {
      items: actions.slice(0, 13).map((item) => ({
        type: "action",
        action: {
          type: "postback",
          label: item.label.slice(0, 20),
          data: item.data.slice(0, 300),
          displayText: item.displayText.slice(0, 300),
        },
      })),
    },
  };
}

export function textMessage(text: string, quickReplies?: Array<{ label: string; text: string }>): LineTextMessage {
  const trimmed = text.trim().slice(0, 4900);
  const message: LineTextMessage = { type: "text", text: trimmed || "ครับ" };
  if (quickReplies && quickReplies.length > 0) {
    message.quickReply = {
      items: quickReplies.slice(0, 13).map((item) => ({
        type: "action",
        action: {
          type: "message",
          label: item.label.slice(0, 20),
          text: item.text.slice(0, 300),
        },
      })),
    };
  }
  return message;
}

export const LINE_TEXT_LIMIT = 4900;
export const LINE_REPLY_MESSAGE_LIMIT = 5;
const PARALLEL_ANSWER_LABELS = ["【Gemini Hydrogen】", "【Gemini Helium】"] as const;

function splitTextChunks(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    // Never split a surrogate pair.
    const tail = rest.charCodeAt(cut - 1);
    if (tail >= 0xd800 && tail <= 0xdbff) cut -= 1;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function shortenFairly(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = "\n…";
  return `${splitTextChunks(text, Math.max(1, limit - marker.length))[0] ?? ""}${marker}`.slice(0, limit);
}

/**
 * Turns one chat answer into LINE text messages.
 * Ordinary answers keep the existing single-message behavior.
 * A parallel Hydrogen + Helium answer is sent as one message per model, so the
 * 4900-character cut cannot drop the second answer. Each part is split further
 * only when needed, within LINE's 5-message reply limit; past that, both parts
 * are shortened to share the available space.
 */
export function chatTextMessages(text: string): LineTextMessage[] {
  const trimmed = text.trim();
  const [hydrogenLabel, heliumLabel] = PARALLEL_ANSWER_LABELS;
  const heliumAt = trimmed.startsWith(hydrogenLabel) ? trimmed.indexOf(`\n${heliumLabel}`) : -1;
  if (heliumAt < 0) return [textMessage(trimmed)];
  const parts = [trimmed.slice(0, heliumAt).trim(), trimmed.slice(heliumAt + 1).trim()];
  if (parts.join("\n\n").length <= LINE_TEXT_LIMIT && parts.every((part) => part.length <= LINE_TEXT_LIMIT)) {
    return [textMessage(trimmed)];
  }
  let chunks = parts.map((part) => splitTextChunks(part, LINE_TEXT_LIMIT));
  if (chunks[0]!.length + chunks[1]!.length > LINE_REPLY_MESSAGE_LIMIT) {
    // Give each answer a fair share of the 5 messages, letting a short answer lend its spare slots.
    const half = Math.floor(LINE_REPLY_MESSAGE_LIMIT / 2);
    const firstSlots = Math.min(chunks[0]!.length, Math.max(half, LINE_REPLY_MESSAGE_LIMIT - chunks[1]!.length));
    const slots = [firstSlots, LINE_REPLY_MESSAGE_LIMIT - firstSlots];
    chunks = chunks.map((partChunks, index) => {
      const kept = partChunks.slice(0, slots[index]!);
      if (partChunks.length > kept.length) {
        const last = kept.length - 1;
        kept[last] = shortenFairly(partChunks.slice(last).join("\n"), LINE_TEXT_LIMIT);
      }
      return kept;
    });
  }
  return chunks.flat().map((chunk) => textMessage(chunk));
}

export function linkCard(input: { altText: string; title: string; body: string; label: string; url: string }): LineMessage {
  return {
    type: "flex",
    altText: input.altText.slice(0, 400),
    contents: {
      type: "bubble",
      size: "mega",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        contents: [
          { type: "text", text: input.title.slice(0, 80), weight: "bold", size: "lg", wrap: true, color: "#1E2A22" },
          { type: "text", text: input.body.slice(0, 300), size: "sm", wrap: true, color: "#5E6B60" },
          {
            type: "button",
            style: "primary",
            color: "#F57C00",
            height: "sm",
            action: { type: "uri", label: input.label.slice(0, 20), uri: input.url },
          },
        ],
      },
    },
  };
}

const ALT_TEXT_LIMIT = 400;
const BODY_TEXT_LIMIT = 2000;
const FALLBACK_TITLE = "มีเรื่องต้องทำครับ";
const TITLE_COLOR = hexColor("#111827");
const TIME_COLOR = hexColor("#4B5563");
const WHITE = hexColor("#FFFFFF");
const DONE_COLOR = hexColor("#16A34A");

interface ReminderTone {
  banner: string;
  accent: string;
  border: string;
  label: string;
}

function hexColor(color: string): string {
  if (!/^#[0-9A-F]{6}$/.test(color)) throw new Error(`Invalid Flex color: ${color}`);
  return color;
}

function tone(banner: string, accent: string, border: string, label: string): ReminderTone {
  if (!label.trim()) throw new Error("Flex tone label is empty");
  return { banner: hexColor(banner), accent: hexColor(accent), border: hexColor(border), label };
}

/** Red: persisted `urgent`, or the strongest phrases. Orange: สำคัญ / ปานกลาง. Blue: everything else. */
const CRITICAL = tone("#DC2626", "#FEF2F2", "#FCA5A5", "🚨 ด่วน ห้ามพลาด");
const IMPORTANT = tone("#EA580C", "#FFF7ED", "#FDBA74", "⚡ สำคัญ");
const NORMAL = tone("#0284C7", "#F0F9FF", "#7DD3FC", "🔔 แจ้งเตือน");

export type ReminderNoticeInput = Pick<ReminderRecord, "id" | "text" | "urgent"> &
  Partial<Pick<ReminderRecord, "nextFireAt" | "hour" | "minute">>;

function reminderTone(reminder: Pick<ReminderNoticeInput, "urgent" | "text">): ReminderTone {
  const urgency = classifyReminderUrgency(reminder);
  if (urgency === "urgent") return CRITICAL;
  if (urgency === "important") return IMPORTANT;
  return NORMAL;
}

function truncateText(value: string, max: number): string {
  if (max <= 0) return "";
  if (value.length <= max) return value;
  const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });
  let out = "";
  for (const { segment } of segmenter.segment(value)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  if (out) return out;
  let end = Math.min(max, value.length);
  const tail = value.charCodeAt(end - 1);
  if (tail >= 0xd800 && tail <= 0xdbff) end -= 1;
  return value.slice(0, Math.max(end, 0));
}

function reminderTitle(text: string | null | undefined): string {
  const visible = (text ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  return truncateText(visible, BODY_TEXT_LIMIT) || FALLBACK_TITLE;
}

function buildAltText(label: string, title: string): string {
  const text = truncateText(`${label}: ${title}`, ALT_TEXT_LIMIT).trim();
  return text || label;
}

function validDate(value: Date | null | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function formatClock(hour: number | null | undefined, minute: number | null | undefined): string | null {
  if (typeof hour !== "number" || typeof minute !== "number") return null;
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `⏰ ${formatHm(hour, minute)} น.`;
}

function formatDue(due: Date, now: Date): string {
  const clock = formatHm(bkkParts(due).hour, bkkParts(due).minute);
  if (!validDate(now)) return `⏰ ${formatBkk(due)}`;
  const dueKey = formatBkkDateKey(due);
  if (dueKey === formatBkkDateKey(now)) return `⏰ วันนี้ ${clock} น.`;
  if (dueKey === formatBkkDateKey(addBkkDays(now, 1, 12, 0))) return `⏰ พรุ่งนี้ ${clock} น.`;
  if (dueKey === formatBkkDateKey(addBkkDays(now, -1, 12, 0))) return `⏰ เมื่อวาน ${clock} น.`;
  return `⏰ ${formatBkk(due)}`;
}

function scheduleText(reminder: ReminderNoticeInput, now: Date): string | null {
  if (validDate(reminder.nextFireAt)) return formatDue(reminder.nextFireAt, now);
  return formatClock(reminder.hour, reminder.minute);
}

function titleText(text: string): LineFlexText {
  return { type: "text", text, size: "xxl", weight: "bold", color: TITLE_COLOR, wrap: true };
}

function timeText(text: string): LineFlexText {
  return { type: "text", text, size: "md", color: TIME_COLOR, wrap: true };
}

function postbackButton(
  label: string,
  data: string,
  displayText: string,
  style: "primary" | "secondary",
  color?: string,
): LineFlexButton {
  const button: LineFlexButton = {
    type: "button",
    style,
    height: "md",
    action: { type: "postback", label, data, displayText },
  };
  if (color) button.color = color;
  return button;
}

export function reminderNotice(reminder: ReminderNoticeInput, now: Date = new Date()): LineFlexMessage {
  const clock = validDate(now) ? now : new Date();
  const toneForCard = reminderTone(reminder);
  const title = reminderTitle(reminder.text);
  const when = scheduleText(reminder, clock)?.trim() ?? "";
  const body: LineFlexComponent[] = [titleText(title)];
  if (when) body.push(timeText(when));
  const id = reminder.id;
  return {
    type: "flex",
    altText: buildAltText(toneForCard.label, title),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        paddingAll: "lg",
        backgroundColor: toneForCard.banner,
        contents: [
          {
            type: "text",
            text: toneForCard.label,
            color: WHITE,
            weight: "bold",
            size: "xl",
            align: "center",
            wrap: true,
          },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        paddingAll: "xl",
        backgroundColor: toneForCard.accent,
        borderColor: toneForCard.border,
        borderWidth: "light",
        contents: body,
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "md",
        backgroundColor: WHITE,
        contents: [
          postbackButton("เรียบร้อย", `a=done&id=${id}`, "เรียบร้อย", "primary", DONE_COLOR),
          postbackButton("เลื่อน 1 ชม.", `a=snooze&id=${id}`, "เลื่อน 1 ชม.", "secondary"),
        ],
      },
    },
  };
}

export function wipeConfirmMessage(): LineMessage {
  return {
    type: "template",
    altText: "ยืนยันลบข้อมูลทั้งหมด",
    template: {
      type: "confirm",
      text: "ลบข้อมูลทั้งหมดของตุ๋ยดุ้ยไหมครับ? ลบแล้วกู้คืนไม่ได้ครับ",
      actions: [
        { type: "postback", label: "ลบทั้งหมด", data: "a=wipe_yes", displayText: "ลบทั้งหมด" },
        { type: "postback", label: "ยกเลิก", data: "a=wipe_no", displayText: "ยกเลิก" },
      ],
    },
  };
}

export function parsePostback(data: string): { action: string; id?: string } {
  const params = new URLSearchParams(data);
  const id = params.get("id") ?? undefined;
  return { action: params.get("a") ?? "", id };
}

export function imageMessage(urls: { originalContentUrl: string; previewImageUrl: string }): LineMessage {
  return { type: "image", originalContentUrl: urls.originalContentUrl, previewImageUrl: urls.previewImageUrl };
}

export function messagePlainText(message: LineMessage): string {
  if (message.type === "text") return message.text;
  if (message.type === "image") return "[รูปภาพ]";
  if (message.type === "flex") return message.altText;
  if (message.type === "sticker") return "สติกเกอร์";
  return message.template.text;
}

export type { LinePostbackAction };

import { isAmbiguous, rankByQuery } from "@/src/search/thai";
import type { AssetKind, AssetRecord, MemoryRecord, PendingAction } from "@/src/db/types";
import { MIN_EXTRACTED_TEXT } from "@/src/ai/client";
import { readDocument } from "@/src/files/extract";
import { discardAsset, removeStoredFiles } from "@/src/files/vault";
import { messagePlainText, textMessage, wipeConfirmMessage } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";
import { detectIntent, type Intent } from "@/src/bot/intent";
import { replyHelp, replyProMenu, replyReminderMenu, replySearchMenu, replySettings, replyToday, replyVault } from "@/src/bot/menus";
import { buildSystemPrompt, dateTimeText, greetText, offlineChatText, thanksText } from "@/src/bot/persona";
import type { BotDeps } from "@/src/bot/types";
import { describeReminder, formatReminderList } from "@/src/reminders/format";
import { latestAckable, markDone, snoozeReminder } from "@/src/reminders/engine";
import { formatBkk } from "@/src/time/bangkok";
import { cleanTaskFromSchedule, parseSchedule } from "@/src/reminders/parse";

const PENDING_MS = 10 * 60 * 1000;

function expires(now: Date): string {
  return new Date(now.getTime() + PENDING_MS).toISOString();
}

function activePending(pending: PendingAction | null, now: Date): PendingAction | null {
  if (!pending) return null;
  if (new Date(pending.expiresAt).getTime() <= now.getTime()) return null;
  return pending;
}

async function remember(deps: BotDeps, userId: string, userText: string, messages: LineMessage[]): Promise<void> {
  await deps.repo.addMessage(userId, "user", userText.slice(0, 4000));
  await deps.repo.addMessage(userId, "assistant", messages.map(messagePlainText).join("\n").slice(0, 2000));
}

function assetText(asset: AssetRecord): string {
  return [asset.title, asset.filename, asset.summary, asset.extractedText].filter(Boolean).join("\n");
}

function formatHits(title: string, lines: string[]): string {
  if (lines.length === 0) return `${title}: ยังไม่เจอค่ะ`;
  return `${title}\n${lines.map((line, index) => `${index + 1}. ${line}`).join("\n")}`;
}

function publicFileLink(url: string | null, indent = ""): string {
  if (!url || !/^https?:\/\//i.test(url)) return "";
  return `\n${indent}${url}`;
}

function savedFileSuffix(url: string | null): string {
  const link = publicFileLink(url);
  if (link) return link;
  if (url?.startsWith("r2://")) return "\nเปิดดูไฟล์ได้ในแอปค่ะ";
  return "";
}

function snippet(asset: AssetRecord): string {
  const body = (asset.summary || asset.extractedText || asset.filename || "ไม่มีคำอธิบาย").replace(/\s+/g, " ").slice(0, 180);
  return `${asset.title || asset.filename || asset.kind}: ${body}${publicFileLink(asset.blobUrl, "   ")}`;
}

async function replyDone(deps: BotDeps, userId: string, now: Date): Promise<LineMessage[]> {
  const reminder = await latestAckable(deps.repo, userId, now);
  if (!reminder) return [textMessage("ยังไม่มีเตือนที่รอกดเรียบร้อยค่ะ")];
  const result = await markDone(deps.repo, reminder.id, userId, now);
  if (!result.ok || result.kind !== "done") return [textMessage("ปิดเตือนนี้ไม่ได้แล้วค่ะ")];
  if (result.recurring) return [textMessage(`เรียบร้อยค่ะ รอบนี้ของ "${result.reminder.text}" จบแล้ว รอบถัดไป ${describeReminder(result.reminder)}`)];
  return [textMessage(`เรียบร้อยค่ะ ปิดเตือน "${result.reminder.text}" แล้ว`)];
}

async function replySnooze(deps: BotDeps, userId: string, now: Date): Promise<LineMessage[]> {
  const reminder = await latestAckable(deps.repo, userId, now);
  if (!reminder) return [textMessage("ยังไม่มีเตือนให้เลื่อนค่ะ")];
  const result = await snoozeReminder(deps.repo, reminder.id, userId, now);
  if (!result.ok || result.kind !== "snoozed" || !result.reminder.nextFireAt) return [textMessage("เลื่อนเตือนนี้ไม่ได้ค่ะ")];
  return [textMessage(`เลื่อน "${result.reminder.text}" ไปอีก 1 ชั่วโมงค่ะ\n${formatBkk(result.reminder.nextFireAt)}`)];
}

async function pickOne<T extends { id: string }>(
  deps: BotDeps,
  userId: string,
  now: Date,
  op: "cancel_reminder" | "delete_memory" | "delete_asset",
  ranked: Array<{ item: T; score: number }>,
  label: (item: T) => string,
  empty: string,
): Promise<{ messages: LineMessage[]; chosen?: T }> {
  if (ranked.length === 0) return { messages: [textMessage(empty)] };
  if (isAmbiguous(ranked)) {
    await deps.repo.setPending(userId, {
      type: "pick",
      op,
      ids: ranked.map((row) => row.item.id),
      expiresAt: expires(now),
    });
    const lines = ranked.map((row, index) => `${index + 1}. ${label(row.item)}`);
    return { messages: [textMessage(`เจอหลายรายการค่ะ ตอบเลขได้เลย\n${lines.join("\n")}`)] };
  }
  return { messages: [], chosen: ranked[0]?.item };
}

async function dispatch(userId: string, text: string, intent: Intent, deps: BotDeps): Promise<LineMessage[]> {
  const now = deps.now();

  switch (intent.type) {
    case "greet":
      return [textMessage(greetText())];
    case "thanks":
      return [textMessage(thanksText())];
    case "help":
      return replyHelp(deps, userId);
    case "menu_reminder":
      return replyReminderMenu(deps, userId);
    case "menu_search":
      return replySearchMenu(deps, userId);
    case "menu_pro":
      return replyProMenu(deps, userId);
    case "app_today":
      return replyToday(deps, userId);
    case "app_vault":
      return replyVault(deps, userId);
    case "app_settings":
      return replySettings(deps, userId);
    case "wipe_request": {
      await deps.repo.setPending(userId, { type: "wipe", expiresAt: expires(now) });
      return [wipeConfirmMessage(), textMessage("ถ้าใช่ พิมพ์ \"ยืนยัน\" หรือกดลบทั้งหมดได้เลยค่ะ")];
    }
    case "morning_off": {
      await deps.repo.setMorning(userId, { enabled: false });
      return [textMessage("ปิดสรุปเช้าให้แล้วค่ะ")];
    }
    case "morning_on": {
      await deps.repo.setMorning(userId, { enabled: true });
      const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
      return [textMessage(`เปิดสรุปเช้าให้แล้วค่ะ เวลา ${user.morningSummaryTime} น.`)];
    }
    case "morning_set": {
      await deps.repo.setMorning(userId, { time: intent.time, enabled: true });
      return [textMessage(`ได้ค่ะ สรุปเช้าจะส่งประมาณ ${intent.time} น. ตามเวลาไทย`)];
    }
    case "reminder_list":
      return [textMessage(formatReminderList(await deps.repo.listReminders(userId)))];
    case "reminder_cancel_all": {
      const reminders = await deps.repo.listReminders(userId);
      for (const reminder of reminders) {
        await deps.repo.updateReminder(reminder.id, { status: "cancelled", nextFireAt: null, snoozed: false });
      }
      return [textMessage(reminders.length ? `ยกเลิกเตือน ${reminders.length} รายการแล้วค่ะ` : "ไม่มีเตือนให้ยกเลิกค่ะ")];
    }
    case "reminder_cancel": {
      const reminders = await deps.repo.listReminders(userId);
      const ranked = rankByQuery(reminders, intent.query, (reminder) => reminder.text, 5);
      const picked = await pickOne(deps, userId, now, "cancel_reminder", ranked, (reminder) => reminder.text, `ไม่เจอเตือน "${intent.query}" ค่ะ`);
      if (!picked.chosen) return picked.messages;
      await deps.repo.updateReminder(picked.chosen.id, { status: "cancelled", nextFireAt: null, snoozed: false });
      return [textMessage(`ยกเลิกเตือน "${picked.chosen.text}" แล้วค่ะ`)];
    }
    case "reminder_edit": {
      const reminders = await deps.repo.listReminders(userId);
      const ranked = rankByQuery(reminders, intent.query, (reminder) => reminder.text, 5);
      if (ranked.length === 0) return [textMessage(`ไม่เจอเตือน "${intent.query}" ค่ะ`)];
      if (isAmbiguous(ranked)) {
        const lines = ranked.map((row, index) => `${index + 1}. ${row.item.text}`);
        return [textMessage(`เจอหลายเตือนค่ะ ระบุชื่อให้ชัดอีกนิดนะคะ\n${lines.join("\n")}`)];
      }
      const target = ranked[0]!.item;
      const schedule = parseSchedule(intent.rest, now);
      if (!schedule) {
        const updated = await deps.repo.updateReminder(target.id, { text: intent.rest });
        return [textMessage(`แก้ข้อความเตือนเป็น "${updated?.text ?? intent.rest}" แล้วค่ะ`)];
      }
      const leftover = cleanTaskFromSchedule(intent.rest, schedule.spans);
      const updated = await deps.repo.updateReminder(target.id, {
        text: leftover.length >= 2 ? leftover : target.text,
        nextFireAt: schedule.nextFireAt,
        recurrence: schedule.recurrence,
        hour: schedule.hour,
        minute: schedule.minute,
        weekday: schedule.weekday,
        dayOfMonth: schedule.dayOfMonth,
        snoozed: false,
        urgentRepings: 0,
      });
      return [textMessage(`เลื่อนเตือน "${updated?.text ?? target.text}" แล้วค่ะ\n${updated ? describeReminder(updated) : ""}`)];
    }
    case "reminder_ack_done":
      return replyDone(deps, userId, now);
    case "reminder_ack_snooze":
      return replySnooze(deps, userId, now);
    case "reminder_needs_time":
      return [textMessage(`ได้ค่ะ จะให้เตือนเรื่อง "${intent.text}" ตอนไหนคะ เช่น พรุ่งนี้เช้า หรือ 2 ทุ่ม${intent.urgent ? " (โหมดด่วน)" : ""}`)];
    case "reminder_create": {
      const reminder = await deps.repo.addReminder({
        lineUserId: userId,
        text: intent.draft.text,
        nextFireAt: intent.draft.nextFireAt,
        recurrence: intent.draft.recurrence,
        hour: intent.draft.hour,
        minute: intent.draft.minute,
        weekday: intent.draft.weekday,
        dayOfMonth: intent.draft.dayOfMonth,
        urgent: intent.draft.urgent,
      });
      const urgent = reminder.urgent ? "\nโหมดด่วนค่ะ ถ้ายังไม่กดเรียบร้อย ตุ๋ยดุ้ยจะทวงซ้ำ" : "";
      return [textMessage(`ตั้งเตือนให้แล้วค่ะ\n${reminder.text}\n${describeReminder(reminder)}${urgent}`)];
    }
    case "memory_save": {
      const memory = await deps.repo.addMemory(userId, intent.content);
      return [textMessage(`จำไว้ให้แล้วค่ะ\n${memory.content}`)];
    }
    case "memory_list": {
      const memories = await deps.repo.listMemories(userId);
      if (memories.length === 0) return [textMessage("ยังไม่มีความจำที่จดไว้ค่ะ")];
      return [textMessage(formatHits("ความจำที่ตุ๋ยดุ้ยเก็บไว้", memories.slice(0, 15).map((memory) => memory.content)))];
    }
    case "memory_search": {
      const ranked = rankByQuery(await deps.repo.listMemories(userId), intent.query, (memory) => memory.content, 5);
      if (ranked.length === 0) return [textMessage("ยังนึกไม่ออกว่าเคยจำเรื่องนี้ไว้ค่ะ")];
      return [textMessage(formatHits("ที่จำไว้ได้ค่ะ", ranked.map((row) => row.item.content)))];
    }
    case "memory_delete": {
      const ranked = rankByQuery(await deps.repo.listMemories(userId), intent.query, (memory) => memory.content, 5);
      const picked = await pickOne(deps, userId, now, "delete_memory", ranked, (memory) => memory.content, "ไม่เจอความจำข้อนั้นค่ะ");
      if (!picked.chosen) return picked.messages;
      await deps.repo.deleteMemory(userId, picked.chosen.id);
      return [textMessage(`ลบความจำ "${picked.chosen.content}" แล้วค่ะ`)];
    }
    case "note_save": {
      await deps.repo.addAsset({ lineUserId: userId, kind: "note", title: intent.content.slice(0, 80), summary: intent.content, extractedText: intent.content });
      return [textMessage(`จดไว้ให้แล้วค่ะ\n${intent.content}`)];
    }
    case "note_list":
      return [textMessage(formatAssetList(await deps.repo.listAssets(userId), "note", "โน้ต"))];
    case "note_search":
      return [textMessage(await searchAssets(deps, userId, intent.query, "note", "โน้ต"))];
    case "note_delete":
      return deleteAssets(deps, userId, now, intent.query, "note");
    case "asset_search":
      return [textMessage(await searchAssets(deps, userId, intent.query, intent.kind, intent.kind === "image" ? "รูป" : "ไฟล์"))];
    case "search_all":
      return searchEverything(deps, userId, intent.query);
    case "datetime": {
      const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
      return [textMessage(dateTimeText(now, user.nickname, user.tone))];
    }
    case "chat":
      return chat(deps, userId, text);
    default:
      return [textMessage(offlineChatText())];
  }
}

function formatAssetList(assets: AssetRecord[], kind: AssetKind, label: string): string {
  const mine = assets.filter((asset) => asset.kind === kind).slice(0, 10);
  if (mine.length === 0) return `ยังไม่มี${label}ค่ะ`;
  return formatHits(`${label}ที่เก็บไว้`, mine.map(snippet));
}

async function searchAssets(deps: BotDeps, userId: string, query: string, kind: AssetKind, label: string): Promise<string> {
  const assets = (await deps.repo.listAssets(userId)).filter((asset) => asset.kind === kind);
  if (!query) return formatAssetList(assets, kind, label);
  const ranked = rankByQuery(assets, query, assetText, 5);
  if (ranked.length === 0) return `ไม่เจอ${label}เรื่อง "${query}" ค่ะ`;
  return formatHits(`เจอ${label}ค่ะ`, ranked.map((row) => snippet(row.item)));
}

async function deleteAssets(deps: BotDeps, userId: string, now: Date, query: string, kind: AssetKind): Promise<LineMessage[]> {
  const assets = (await deps.repo.listAssets(userId)).filter((asset) => asset.kind === kind);
  if (!query || query === "ทั้งหมด") {
    for (const asset of assets) await discardAsset(deps.repo, deps.files, userId, asset.id);
    return [textMessage(assets.length ? `ลบ${kind === "note" ? "โน้ต" : "รายการ"} ${assets.length} รายการแล้วค่ะ` : "ไม่มีรายการให้ลบค่ะ")];
  }
  const ranked = rankByQuery(assets, query, assetText, 5);
  const picked = await pickOne(deps, userId, now, "delete_asset", ranked, snippet, "ไม่เจอรายการนั้นค่ะ");
  if (!picked.chosen) return picked.messages;
  await discardAsset(deps.repo, deps.files, userId, picked.chosen.id);
  return [textMessage(`ลบ "${picked.chosen.title || picked.chosen.filename || "รายการ"}" แล้วค่ะ`)];
}

async function searchEverything(deps: BotDeps, userId: string, query: string): Promise<LineMessage[]> {
  const memories = rankByQuery(await deps.repo.listMemories(userId), query, (memory: MemoryRecord) => memory.content, 3);
  const assets = rankByQuery(await deps.repo.listAssets(userId), query, assetText, 3);
  if (memories.length === 0 && assets.length === 0) return [textMessage(`ไม่เจออะไรเกี่ยวกับ "${query}" ค่ะ`)];
  const parts = [];
  if (memories.length) parts.push(formatHits("ความจำ", memories.map((row) => row.item.content)));
  if (assets.length) parts.push(formatHits("โน้ตและไฟล์", assets.map((row) => snippet(row.item))));
  return [textMessage(parts.join("\n\n"))];
}

async function chat(deps: BotDeps, userId: string, text: string): Promise<LineMessage[]> {
  if (!deps.ai.enabled) return [textMessage(offlineChatText())];
  const now = deps.now();
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const memories = rankByQuery(await deps.repo.listMemories(userId), text, (memory) => memory.content, 5).map((row) => row.item.content);
  const reminders = (await deps.repo.listReminders(userId)).slice(0, 8).map((reminder) => `${reminder.text} (${describeReminder(reminder)})`);
  const notes = (await deps.repo.listAssets(userId)).slice(0, 5).map(snippet);
  const history = (await deps.repo.recentMessages(userId, 8)).map((message) => ({
    role: message.role,
    content: message.content,
  }));
  try {
    const answer = await deps.ai.chat({
      system: buildSystemPrompt({
        memories,
        reminders,
        notes,
        nickname: user.nickname,
        tone: user.tone,
        now,
      }),
      history,
      user: text,
      aiMode: user.aiMode,
      webSearchEnabled: user.webSearchEnabled,
    });
    return [textMessage(answer)];
  } catch (error) {
    console.error("ai chat failed", error instanceof Error ? error.message : error);
    return [textMessage("ตุ๋ยดุ้ยติดขัดตอนคิดคำตอบค่ะ ลองใหม่อีกครั้งนะคะ")];
  }
}

async function applyPick(deps: BotDeps, userId: string, pending: Extract<PendingAction, { type: "pick" }>, index: number): Promise<LineMessage[]> {
  const id = pending.ids[index - 1];
  if (!id) return [textMessage("ไม่เจอเลขนั้นค่ะ")];
  await deps.repo.setPending(userId, null);
  if (pending.op === "cancel_reminder") {
    const reminder = await deps.repo.getReminder(id);
    if (!reminder || reminder.lineUserId !== userId || reminder.status !== "active") {
      return [textMessage("ไม่เจอรายการนั้นแล้วค่ะ")];
    }
    await deps.repo.updateReminder(id, { status: "cancelled", nextFireAt: null, snoozed: false });
    return [textMessage(`ยกเลิกเตือน "${reminder.text}" แล้วค่ะ`)];
  }
  if (pending.op === "delete_memory") {
    const memory = (await deps.repo.listMemories(userId)).find((item) => item.id === id);
    await deps.repo.deleteMemory(userId, id);
    return [textMessage(memory ? `ลบความจำ "${memory.content}" แล้วค่ะ` : "ลบความจำแล้วค่ะ")];
  }
  const asset = await deps.repo.getAsset(userId, id);
  await discardAsset(deps.repo, deps.files, userId, id);
  return [textMessage(asset ? `ลบ "${asset.title || asset.filename || "รายการ"}" แล้วค่ะ` : "ลบรายการแล้วค่ะ")];
}

export async function handleText(userId: string, rawText: string, deps: BotDeps): Promise<LineMessage[]> {
  const text = rawText.trim();
  const now = deps.now();
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const pending = activePending(user.pendingAction, now);
  if (user.pendingAction && !pending) await deps.repo.setPending(userId, null);

  let messages: LineMessage[];
  if (pending?.type === "wipe") {
    if (/^(?:ยืนยัน|ยืนยันลบ|ลบเลย|ใช่|ใช่ลบ|ลบทั้งหมด)$/.test(text)) {
      messages = await wipeUserData(deps, userId);
    } else if (/^(?:ยกเลิก|ไม่ลบ|ไม่ใช่|ไม่)$/.test(text)) {
      await deps.repo.setPending(userId, null);
      messages = [textMessage("ยกเลิกการลบแล้วค่ะ ข้อมูลยังอยู่ครบ")];
    } else {
      await deps.repo.setPending(userId, null);
      messages = await dispatch(userId, text, detectIntent(text, now), deps);
    }
  } else if (pending?.type === "pick" && /^[1-9]$/.test(text)) {
    messages = await applyPick(deps, userId, pending, Number(text));
  } else {
    if (pending) await deps.repo.setPending(userId, null);
    messages = await dispatch(userId, text, detectIntent(text, now), deps);
  }

  await remember(deps, userId, text, messages);
  return messages;
}

async function wipeUserData(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const stored = await deps.repo.listStoredFiles(userId);
  await deps.repo.wipeUser(userId);
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  await removeStoredFiles(
    deps.files,
    stored.map((item) => ({ url: item.blobUrl, pathname: item.blobPathname })),
  );
  return [textMessage("ลบข้อมูลทั้งหมดแล้วค่ะ ตุ๋ยดุ้ยเริ่มใหม่กับคุณได้เลย")];
}

export async function handlePostback(userId: string, data: string, deps: BotDeps): Promise<LineMessage[]> {
  const now = deps.now();
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const params = new URLSearchParams(data);
  const action = params.get("a") ?? "";
  const id = params.get("id") ?? "";
  let messages: LineMessage[];

  if (action === "done" && id) {
    const result = await markDone(deps.repo, id, userId, now);
    messages = [textMessage(doneReply(result))];
  } else if (action === "snooze" && id) {
    const result = await snoozeReminder(deps.repo, id, userId, now);
    messages =
      result.ok && result.kind === "snoozed" && result.reminder.nextFireAt
        ? [textMessage(`เลื่อน "${result.reminder.text}" ไปอีก 1 ชั่วโมงค่ะ\n${formatBkk(result.reminder.nextFireAt)}`)]
        : [textMessage("ไม่เจอเตือนนี้แล้วค่ะ")];
  } else if (action === "wipe_yes") {
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    const pending = activePending(user.pendingAction, now);
    if (pending?.type !== "wipe") messages = [textMessage("ไม่มีรายการรอยืนยันแล้วค่ะ พิมพ์ \"ลบข้อมูลทั้งหมด\" อีกครั้งนะคะ")];
    else messages = await wipeUserData(deps, userId);
  } else if (action === "wipe_no") {
    await deps.repo.setPending(userId, null);
    messages = [textMessage("ยกเลิกการลบแล้วค่ะ ข้อมูลยังอยู่ครบ")];
  } else {
    messages = [textMessage("ตุ๋ยดุ้ยไม่เข้าใจปุ่มนี้ค่ะ")];
  }

  await remember(deps, userId, data, messages);
  return messages;
}

function doneReply(result: Awaited<ReturnType<typeof markDone>>): string {
  if (!result.ok || result.kind !== "done") return "ไม่เจอเตือนนี้แล้วค่ะ";
  if (result.recurring) return `เรียบร้อยค่ะ รอบนี้ของ "${result.reminder.text}" จบแล้ว`;
  return `เรียบร้อยค่ะ ปิดเตือน "${result.reminder.text}" แล้ว`;
}

export async function handleImage(
  userId: string,
  input: { messageId?: string; bytes: Uint8Array; contentType: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const filename = `image-${input.messageId ?? Date.now()}.jpg`;
  const stored = await deps.files.save({
    userId,
    filename,
    bytes: input.bytes,
    contentType: input.contentType || "image/jpeg",
  });
  let summary = "เก็บรูปไว้แล้วค่ะ แต่ยังสรุปเนื้อหาไม่ได้";
  if (!deps.ai.enabled) {
    summary = "เก็บรูปไว้แล้วค่ะ ยังอ่านเนื้อหาไม่ได้เพราะยังไม่ได้ตั้งค่า AI";
  } else if (input.bytes.byteLength > 4_500_000) {
    summary = "เก็บรูปไว้แล้วค่ะ ไฟล์ใหญ่ไปหน่อยเลยยังไม่สรุปเนื้อหา";
  } else {
    try {
      summary = await deps.ai.describeImage({ mimeType: input.contentType || "image/jpeg", bytes: input.bytes });
    } catch (error) {
      console.error("image describe failed", error instanceof Error ? error.message : error);
      summary = "เก็บรูปไว้แล้วค่ะ แต่สรุปไม่สำเร็จ";
    }
  }
  const asset = await deps.repo.addAsset({
    lineUserId: userId,
    kind: "image",
    title: summary.slice(0, 80),
    filename,
    mimeType: input.contentType,
    summary,
    blobUrl: stored.url,
    blobPathname: stored.pathname,
    lineMessageId: input.messageId ?? null,
  });
  const messages = [textMessage(`เก็บรูปให้แล้วค่ะ\n${summary}${savedFileSuffix(asset.blobUrl)}`)];
  await remember(deps, userId, "[รูป]", messages);
  return messages;
}

export async function handleFile(
  userId: string,
  input: { messageId?: string; filename: string; bytes: Uint8Array; contentType: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const stored = await deps.files.save({
    userId,
    filename: input.filename,
    bytes: input.bytes,
    contentType: input.contentType || "application/octet-stream",
  });
  const read = await readDocument(input.filename, input.bytes, input.contentType || "");
  let summary: string;
  if (deps.ai.enabled && (read.text.trim().length >= MIN_EXTRACTED_TEXT || (read.kind === "pdf" && input.bytes.byteLength <= 7_000_000))) {
    try {
      summary = await deps.ai.summarizeDocument({
        filename: input.filename,
        text: read.text,
        pdfBytes: read.kind === "pdf" && read.text.trim().length < MIN_EXTRACTED_TEXT ? input.bytes : undefined,
      });
    } catch (error) {
      console.error("document summary failed", error instanceof Error ? error.message : error);
      summary = read.text.trim()
        ? `เก็บไฟล์ไว้แล้วค่ะ อ่านได้บางส่วนแต่สรุปไม่สำเร็จ\n${read.text.trim().slice(0, 400)}`
        : "เก็บไฟล์ไว้แล้วค่ะ แต่ยังอ่านเนื้อหาไม่ได้";
    }
  } else if (read.text.trim()) {
    summary = read.text.trim().slice(0, 500);
  } else {
    summary = "เก็บไฟล์ไว้แล้วค่ะ แต่ยังอ่านเนื้อหาไม่ได้ (รองรับข้อความ, PDF และ Word)";
  }
  const asset = await deps.repo.addAsset({
    lineUserId: userId,
    kind: "file",
    title: input.filename,
    filename: input.filename,
    mimeType: input.contentType,
    summary,
    extractedText: read.text || null,
    blobUrl: stored.url,
    blobPathname: stored.pathname,
    lineMessageId: input.messageId ?? null,
  });
  const messages = [textMessage(`เก็บไฟล์ ${input.filename} แล้วค่ะ\n${summary}${savedFileSuffix(asset.blobUrl)}`)];
  await remember(deps, userId, `[ไฟล์] ${input.filename}`, messages);
  return messages;
}

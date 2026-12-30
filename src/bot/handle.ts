import { isAmbiguous, rankByQuery } from "@/src/search/thai";
import type { AssetKind, AssetRecord, MemoryRecord, PendingAction } from "@/src/db/types";
import { MIN_EXTRACTED_TEXT } from "@/src/ai/client";
import { readDocument } from "@/src/files/extract";
import { chatTextMessages, imageMessage, linkCard, messagePlainText, textMessage, textWithPostbacks, wipeConfirmMessage } from "@/src/line/messages";
import {
  ImageGenerationError,
  ImagePreparationError,
  generateAndStoreImageDetailed,
  isImageWorkerConfigured,
  parseImageGenerateCommand,
} from "@/src/image-generation/client";
import type { LineMessage } from "@/src/line/types";
import { optionalConversationSticker, requestedConversationStickers } from "@/src/line/stickers";
import { consumePendingImageText, consumeQuotedImageEdit, isImageAction, runImageAction, stageGeneratedImage, stageIncomingImage } from "@/src/bot/image-pending";
import { buildLineImageUrls } from "@/src/image-generation/line-delivery";
import { detectIntent, type Intent } from "@/src/bot/intent";
import { replyHelp, replyProMenu, replyReminderMenu, replySearchMenu, replySettings, replyToday, replyVault } from "@/src/bot/menus";
import { buildSystemPrompt, dateTimeText, enforceMaleVoice, greetText, offlineChatText, thanksText, toneChangedText } from "@/src/bot/persona";
import type { BotDeps } from "@/src/bot/types";
import { describeReminder, formatReminderList } from "@/src/reminders/format";
import { latestAckable, markDone, snoozeReminder } from "@/src/reminders/engine";
import { formatBkk } from "@/src/time/bangkok";
import { cleanTaskFromSchedule, parseSchedule } from "@/src/reminders/parse";
import { parseScheduledReminderAction } from "@/src/reminders/actions";
import { buildContextQuery } from "@/src/bot/context";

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
  if (lines.length === 0) return `${title}: ยังไม่เจอครับ`;
  return `${title}\n${lines.map((line, index) => `${index + 1}. ${line}`).join("\n")}`;
}

function snippet(asset: AssetRecord): string {
  const body = (asset.summary || asset.extractedText || asset.filename || "ไม่มีคำอธิบาย").replace(/\s+/g, " ").slice(0, 180);
  return `${asset.title || asset.filename || asset.kind}: ${body}`;
}

async function replyDone(deps: BotDeps, userId: string, now: Date): Promise<LineMessage[]> {
  const reminder = await latestAckable(deps.repo, userId, now);
  if (!reminder) return [textMessage("ยังไม่มีเตือนที่รอกดเรียบร้อยครับ")];
  const result = await markDone(deps.repo, reminder.id, userId, now);
  if (!result.ok || result.kind !== "done") return [textMessage("ปิดเตือนนี้ไม่ได้แล้วครับ")];
  if (result.recurring) return [textMessage(`เรียบร้อยครับ รอบนี้ของ "${result.reminder.text}" จบแล้ว รอบถัดไป ${describeReminder(result.reminder)}`)];
  return [textMessage(`เรียบร้อยครับ ปิดเตือน "${result.reminder.text}" แล้ว`)];
}

async function replySnooze(deps: BotDeps, userId: string, now: Date): Promise<LineMessage[]> {
  const reminder = await latestAckable(deps.repo, userId, now);
  if (!reminder) return [textMessage("ยังไม่มีเตือนให้เลื่อนครับ")];
  const result = await snoozeReminder(deps.repo, reminder.id, userId, now);
  if (!result.ok || result.kind !== "snoozed" || !result.reminder.nextFireAt) return [textMessage("เลื่อนเตือนนี้ไม่ได้ครับ")];
  return [textMessage(`เลื่อน "${result.reminder.text}" ไปอีก 1 ชั่วโมงครับ\n${formatBkk(result.reminder.nextFireAt)}`)];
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
    return { messages: [textMessage(`เจอหลายรายการครับ ตอบเลขได้เลย\n${lines.join("\n")}`)] };
  }
  return { messages: [], chosen: ranked[0]?.item };
}

async function dispatch(userId: string, text: string, intent: Intent, deps: BotDeps): Promise<LineMessage[]> {
  const now = deps.now();

  switch (intent.type) {
    case "greet":
      return [textMessage(greetText())];
    case "tone_set": {
      const user = await deps.repo.updateProfile(userId, { tone: intent.tone });
      return [textMessage(toneChangedText(intent.tone, user.nickname))];
    }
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
      return [wipeConfirmMessage(), textMessage("ถ้าใช่ พิมพ์ \"ยืนยัน\" หรือกดลบทั้งหมดได้เลยครับ")];
    }
    case "morning_off": {
      await deps.repo.setMorning(userId, { enabled: false });
      return [textMessage("ปิดสรุปเช้าให้แล้วครับ")];
    }
    case "morning_on": {
      await deps.repo.setMorning(userId, { enabled: true });
      const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
      return [textMessage(`เปิดสรุปเช้าให้แล้วครับ เวลา ${user.morningSummaryTime} น.`)];
    }
    case "morning_set": {
      await deps.repo.setMorning(userId, { time: intent.time, enabled: true });
      return [textMessage(`ได้ครับ สรุปเช้าจะส่งประมาณ ${intent.time} น. ตามเวลาไทย`)];
    }
    case "reminder_list":
      return [textMessage(formatReminderList(await deps.repo.listReminders(userId)))];
    case "reminder_cancel_all": {
      const reminders = await deps.repo.listReminders(userId);
      for (const reminder of reminders) {
        await deps.repo.updateReminder(reminder.id, { status: "cancelled", nextFireAt: null, snoozed: false });
      }
      return [textMessage(reminders.length ? `ยกเลิกเตือน ${reminders.length} รายการแล้วครับ` : "ไม่มีเตือนให้ยกเลิกครับ")];
    }
    case "reminder_cancel": {
      const reminders = await deps.repo.listReminders(userId);
      const ranked = rankByQuery(reminders, intent.query, (reminder) => reminder.text, 5);
      const picked = await pickOne(deps, userId, now, "cancel_reminder", ranked, (reminder) => reminder.text, `ไม่เจอเตือน "${intent.query}" ครับ`);
      if (!picked.chosen) return picked.messages;
      await deps.repo.updateReminder(picked.chosen.id, { status: "cancelled", nextFireAt: null, snoozed: false });
      return [textMessage(`ยกเลิกเตือน "${picked.chosen.text}" แล้วครับ`)];
    }
    case "reminder_edit": {
      const reminders = await deps.repo.listReminders(userId);
      const ranked = rankByQuery(reminders, intent.query, (reminder) => reminder.text, 5);
      if (ranked.length === 0) return [textMessage(`ไม่เจอเตือน "${intent.query}" ครับ`)];
      if (isAmbiguous(ranked)) {
        const lines = ranked.map((row, index) => `${index + 1}. ${row.item.text}`);
        return [textMessage(`เจอหลายเตือนครับ ระบุชื่อให้ชัดอีกนิดนะครับ\n${lines.join("\n")}`)];
      }
      const target = ranked[0]!.item;
      const schedule = parseSchedule(intent.rest, now);
      if (!schedule) {
        const updated = await deps.repo.updateReminder(target.id, { text: intent.rest });
        return [textMessage(`แก้ข้อความเตือนเป็น "${updated?.text ?? intent.rest}" แล้วครับ`)];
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
      return [textMessage(`เลื่อนเตือน "${updated?.text ?? target.text}" แล้วครับ\n${updated ? describeReminder(updated) : ""}`)];
    }
    case "reminder_ack_done":
      return replyDone(deps, userId, now);
    case "reminder_ack_snooze":
      return replySnooze(deps, userId, now);
    case "reminder_needs_time":
      return [textMessage(`ได้ครับ จะให้เตือนเรื่อง "${intent.text}" ตอนไหนครับ เช่น พรุ่งนี้เช้า หรือ 2 ทุ่ม${intent.urgent ? " (โหมดด่วน)" : ""}`)];
    case "reminder_create": {
      const reminder = await deps.repo.addReminder({
        lineUserId: userId,
        text: intent.draft.text,
        action: parseScheduledReminderAction(intent.draft.text),
        nextFireAt: intent.draft.nextFireAt,
        recurrence: intent.draft.recurrence,
        hour: intent.draft.hour,
        minute: intent.draft.minute,
        weekday: intent.draft.weekday,
        dayOfMonth: intent.draft.dayOfMonth,
        urgent: intent.draft.urgent,
      });
      const urgent = reminder.urgent ? "\nโหมดด่วนครับ ถ้ายังไม่กดเรียบร้อย ตุ๋ยดุ้ยจะทวงซ้ำ" : "";
      const actionNote = reminder.action?.type === "youtube_latest"
        ? "\nถึงเวลาแล้วจะค้นหาคลิป YouTube ล่าสุดและส่งลิงก์ที่ตรวจสอบได้ให้ครับ"
        : reminder.action?.type === "sports_latest_result"
          ? "\nถึงเวลาแล้วจะค้นหาผลการแข่งขันล่าสุดจากเว็บและส่งผลพร้อมแหล่งอ้างอิงให้ครับ"
          : reminder.action?.type === "assistant_task"
            ? "\nถึงเวลาแล้วจะลงมือทำตามคำสั่ง โดยใช้ข้อมูลจากบทสนทนาที่เกี่ยวข้องและจะไม่แต่งข้อมูลขึ้นเองครับ"
            : "";
      return [textMessage(`ตั้งเตือนให้แล้วครับ\n${reminder.text}\n${describeReminder(reminder)}${actionNote}${urgent}`)];
    }
    case "memory_save": {
      const memory = await deps.repo.addMemory(userId, intent.content);
      return [textMessage(`จำไว้ให้แล้วครับ\n${memory.content}`)];
    }
    case "memory_list": {
      const memories = await deps.repo.listMemories(userId);
      if (memories.length === 0) return [textMessage("ยังไม่มีความจำที่จดไว้ครับ")];
      return [textMessage(formatHits("ความจำที่ตุ๋ยดุ้ยเก็บไว้", memories.slice(0, 15).map((memory) => memory.content)))];
    }
    case "memory_search": {
      const ranked = rankByQuery(await deps.repo.listMemories(userId), intent.query, (memory) => memory.content, 5);
      if (ranked.length === 0) return [textMessage("ยังนึกไม่ออกว่าเคยจำเรื่องนี้ไว้ครับ")];
      return [textMessage(formatHits("ที่จำไว้ได้ครับ", ranked.map((row) => row.item.content)))];
    }
    case "memory_delete": {
      const ranked = rankByQuery(await deps.repo.listMemories(userId), intent.query, (memory) => memory.content, 5);
      const picked = await pickOne(deps, userId, now, "delete_memory", ranked, (memory) => memory.content, "ไม่เจอความจำข้อนั้นครับ");
      if (!picked.chosen) return picked.messages;
      await deps.repo.deleteMemory(userId, picked.chosen.id);
      return [textMessage(`ลบความจำ "${picked.chosen.content}" แล้วครับ`)];
    }
    case "note_save": {
      await deps.repo.addAsset({ lineUserId: userId, kind: "note", title: intent.content.slice(0, 80), summary: intent.content, extractedText: intent.content });
      return [textMessage(`จดไว้ให้แล้วครับ\n${intent.content}`)];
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
  if (mine.length === 0) return `ยังไม่มี${label}ครับ`;
  return formatHits(`${label}ที่เก็บไว้`, mine.map(snippet));
}

async function searchAssets(deps: BotDeps, userId: string, query: string, kind: AssetKind, label: string): Promise<string> {
  const assets = (await deps.repo.listAssets(userId)).filter((asset) => asset.kind === kind);
  if (!query) return formatAssetList(assets, kind, label);
  const ranked = rankByQuery(assets, query, assetText, 5);
  if (ranked.length === 0) return `ไม่เจอ${label}เรื่อง "${query}" ครับ`;
  return formatHits(`เจอ${label}ครับ`, ranked.map((row) => snippet(row.item)));
}

async function deleteStoredAsset(deps: BotDeps, userId: string, asset: AssetRecord): Promise<boolean> {
  if (asset.blobPathname) {
    const removed = await deps.files.remove?.(asset.blobPathname);
    if (!removed) return false;
  }
  return deps.repo.deleteAsset(userId, asset.id);
}

async function deleteAssets(deps: BotDeps, userId: string, now: Date, query: string, kind: AssetKind): Promise<LineMessage[]> {
  const assets = (await deps.repo.listAssets(userId)).filter((asset) => asset.kind === kind);
  if (!query || query === "ทั้งหมด") {
    let deleted = 0;
    let failed = 0;
    for (const asset of assets) {
      if (await deleteStoredAsset(deps, userId, asset)) deleted += 1;
      else failed += 1;
    }
    if (failed > 0) return [textMessage(`ลบสำเร็จ ${deleted} รายการ แต่ลบไฟล์จากพื้นที่จัดเก็บไม่สำเร็จอีก ${failed} รายการ จึงเก็บรายการเหล่านั้นไว้ในคลังให้ลองใหม่ครับ`)];
    return [textMessage(assets.length ? `ลบ${kind === "note" ? "โน้ต" : "รายการ"} ${deleted} รายการแล้วครับ` : "ไม่มีรายการให้ลบครับ")];
  }
  const ranked = rankByQuery(assets, query, assetText, 5);
  const picked = await pickOne(deps, userId, now, "delete_asset", ranked, snippet, "ไม่เจอรายการนั้นครับ");
  if (!picked.chosen) return picked.messages;
  const deleted = await deleteStoredAsset(deps, userId, picked.chosen);
  return [textMessage(deleted
    ? `ลบ "${picked.chosen.title || picked.chosen.filename || "รายการ"}" แล้วครับ`
    : "ลบไฟล์จากพื้นที่จัดเก็บไม่สำเร็จครับ รายการยังอยู่ในคลัง ลองใหม่อีกครั้งนะครับ")];
}

async function searchEverything(deps: BotDeps, userId: string, query: string): Promise<LineMessage[]> {
  const memories = rankByQuery(await deps.repo.listMemories(userId), query, (memory: MemoryRecord) => memory.content, 3);
  const assets = rankByQuery(await deps.repo.listAssets(userId), query, assetText, 3);
  if (memories.length === 0 && assets.length === 0) return [textMessage(`ไม่เจออะไรเกี่ยวกับ "${query}" ครับ`)];
  const parts = [];
  if (memories.length) parts.push(formatHits("ความจำ", memories.map((row) => row.item.content)));
  if (assets.length) parts.push(formatHits("โน้ตและไฟล์", assets.map((row) => snippet(row.item))));
  return [textMessage(parts.join("\n\n"))];
}

async function chat(deps: BotDeps, userId: string, text: string): Promise<LineMessage[]> {
  if (!deps.ai.enabled) return [textMessage(offlineChatText())];
  const now = deps.now();
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  // Keep enough recent turns to resolve short follow-ups and omitted subjects naturally.
  const recentMessages = await deps.repo.recentMessages(userId, 20);
  const contextQuery = buildContextQuery(text, recentMessages);
  const memories = rankByQuery(await deps.repo.listMemories(userId), contextQuery, (memory) => memory.content, 5).map((row) => row.item.content);
  const reminders = (await deps.repo.listReminders(userId)).slice(0, 8).map((reminder) => `${reminder.text} (${describeReminder(reminder)})`);
  const notes = rankByQuery(await deps.repo.listAssets(userId), contextQuery, assetText, 5).map((row) => snippet(row.item));
  const history = recentMessages.map((message) => ({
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
    return chatTextMessages(enforceMaleVoice(answer, user.tone, user.nickname));
  } catch (error) {
    console.error("ai chat failed", error instanceof Error ? error.message : error);
    return [textMessage("ตุ๋ยดุ้ยติดขัดตอนคิดคำตอบครับ ลองใหม่อีกครั้งนะครับ")];
  }
}

async function applyPick(deps: BotDeps, userId: string, pending: Extract<PendingAction, { type: "pick" }>, index: number): Promise<LineMessage[]> {
  const id = pending.ids[index - 1];
  if (!id) return [textMessage("ไม่เจอเลขนั้นครับ")];
  await deps.repo.setPending(userId, null);
  if (pending.op === "cancel_reminder") {
    const reminder = await deps.repo.getReminder(id);
    if (!reminder || reminder.lineUserId !== userId || reminder.status !== "active") {
      return [textMessage("ไม่เจอรายการนั้นแล้วครับ")];
    }
    await deps.repo.updateReminder(id, { status: "cancelled", nextFireAt: null, snoozed: false });
    return [textMessage(`ยกเลิกเตือน "${reminder.text}" แล้วครับ`)];
  }
  if (pending.op === "delete_memory") {
    const memory = (await deps.repo.listMemories(userId)).find((item) => item.id === id);
    await deps.repo.deleteMemory(userId, id);
    return [textMessage(memory ? `ลบความจำ "${memory.content}" แล้วครับ` : "ลบความจำแล้วครับ")];
  }
  const asset = (await deps.repo.listAssets(userId)).find((item) => item.id === id);
  if (!asset) return [textMessage("ไม่เจอรายการนั้นแล้วครับ")];
  const deleted = await deleteStoredAsset(deps, userId, asset);
  return [textMessage(deleted
    ? `ลบ "${asset.title || asset.filename || "รายการ"}" แล้วครับ`
    : "ลบไฟล์จากพื้นที่จัดเก็บไม่สำเร็จครับ รายการยังอยู่ในคลัง ลองใหม่อีกครั้งนะครับ")];
}

async function routeText(
  userId: string,
  text: string,
  deps: BotDeps,
  quotedMessageId?: string,
): Promise<LineMessage[]> {
  // Handle sticker requests and sticker-related follow-ups before AI/search routing.
  const recent = await deps.repo.recentMessages(userId, 8);
  const stickerReply = requestedConversationStickers(text, recent.map((message) => message.content).join("\n"));
  if (stickerReply) return stickerReply;
  if (quotedMessageId) {
    const quotedEdit = await consumeQuotedImageEdit(userId, text, quotedMessageId, deps);
    if (quotedEdit) return quotedEdit;
  }
  const imageMessages = await consumePendingImageText(userId, text, deps);
  if (imageMessages) return imageMessages;

  if (isImageWorkerConfigured(deps.config)) {
    const imageCommand = parseImageGenerateCommand(text);
    if (imageCommand) {
      if (!imageCommand.prompt) {
        return [textMessage("บอกลักษณะรูปที่อยากให้สร้างเพิ่มอีกนิด เช่น สร้างรูปแมวใส่ชุดนักบินอวกาศ")];
      }
      try {
        const stored = await generateAndStoreImageDetailed(
          deps.config,
          deps.files,
          deps.repo,
          { userId, prompt: imageCommand.prompt },
          { now: deps.now },
        );
        // Keep the result as this user's newest pending image so a follow-up edit applies to it.
        await stageGeneratedImage(userId, stored, deps);
        let urls = null;
        try {
          urls = await buildLineImageUrls(deps.files, userId, stored);
        } catch (error) {
          console.error("LINE image message preparation failed", error instanceof Error ? error.message : "unknown");
        }
        if (urls) return [textMessage("สร้างรูปให้แล้วครับ"), imageMessage(urls)];
        return [
          textMessage("สร้างรูปให้แล้วครับ"),
          linkCard({
            altText: "ภาพที่สร้างด้วย TuiDui AI",
            title: "ภาพที่สร้างแล้ว",
            body: imageCommand.prompt.slice(0, 240),
            label: "เปิดรูป",
            url: stored.url,
          }),
        ];
      } catch (error) {
        console.error("image generation failed", error instanceof Error ? error.message : "unknown");
        if (error instanceof ImageGenerationError || error instanceof ImagePreparationError) {
          return [textMessage(error.userMessage)];
        }
        return [textMessage("ตอนนี้สร้างรูปไม่สำเร็จครับ ลองใหม่อีกครั้งภายหลังได้ครับ")];
      }
    }
  }
  return dispatch(userId, text, detectIntent(text, deps.now()), deps);
}

export async function handleText(
  userId: string,
  rawText: string,
  deps: BotDeps,
  options: { includeOptionalSticker?: boolean; quotedMessageId?: string } = {},
): Promise<LineMessage[]> {
  const text = rawText.trim();
  const now = deps.now();
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const pending = activePending(user.pendingAction, now);
  if (user.pendingAction && !pending) {
    if (user.pendingAction.type === "media") await deps.files.remove?.(user.pendingAction.blobPathname);
    await deps.repo.setPending(userId, null);
  }

  let messages: LineMessage[];
  if (pending?.type === "wipe") {
    if (/^(?:ยืนยัน|ยืนยันลบ|ลบเลย|ใช่|ใช่ลบ|ลบทั้งหมด)$/.test(text)) {
      messages = await wipeUserData(deps, userId);
    } else if (/^(?:ยกเลิก|ไม่ลบ|ไม่ใช่|ไม่)$/.test(text)) {
      await deps.repo.setPending(userId, null);
      messages = [textMessage("ยกเลิกการลบแล้วครับ ข้อมูลยังอยู่ครบ")];
    } else {
      await deps.repo.setPending(userId, null);
      messages = await routeText(userId, text, deps, options.quotedMessageId);
    }
  } else if (pending?.type === "pick" && /^[1-9]$/.test(text)) {
    messages = await applyPick(deps, userId, pending, Number(text));
  } else if (pending?.type === "media") {
    messages = await handlePendingFileChoice(userId, text, pending, deps);
  } else {
    if (pending) await deps.repo.setPending(userId, null);
    messages = await routeText(userId, text, deps, options.quotedMessageId);
  }

  if (options.includeOptionalSticker !== false && messages.length === 1 && messages[0]?.type === "text") {
    const recent = await deps.repo.recentMessages(userId, 8);
    const stickerContext = recent.map((message) => message.content).join("\n");
    const requestedStickers = requestedConversationStickers(text, stickerContext);
    if (requestedStickers) messages.push(...requestedStickers);
    else {
      const sticker = optionalConversationSticker(text);
      if (sticker) messages.push(sticker);
    }
  }

  await remember(deps, userId, text, messages);
  return messages;
}

async function wipeUserData(deps: BotDeps, userId: string): Promise<LineMessage[]> {
  const [assets, user, pendingImages] = await Promise.all([
    deps.repo.listAssets(userId),
    deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault }),
    deps.repo.listPendingImages(userId, 50),
  ]);
  const paths = new Set<string>();
  for (const asset of assets) if (asset.blobPathname) paths.add(asset.blobPathname);
  if (user.pendingAction?.type === "media") paths.add(user.pendingAction.blobPathname);
  for (const image of pendingImages) if (image.blobPathname) paths.add(image.blobPathname);
  for (const pathname of paths) {
    const removed = await deps.files.remove?.(pathname);
    if (!removed) {
      return [textMessage("ลบข้อมูลทั้งหมดไม่สำเร็จ เพราะลบไฟล์บางรายการจากพื้นที่จัดเก็บไม่ได้ครับ ข้อมูลในคลังยังอยู่ กรุณาลองใหม่อีกครั้ง")];
    }
  }
  await deps.repo.wipeUser(userId);
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  return [textMessage("ลบข้อมูลทั้งหมดแล้วครับ ตุ๋ยดุ้ยเริ่มใหม่กับคุณได้เลย")];
}

export async function handlePostback(userId: string, data: string, deps: BotDeps): Promise<LineMessage[]> {
  const now = deps.now();
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const params = new URLSearchParams(data);
  const action = params.get("action") ?? params.get("a") ?? "";
  const id = params.get("id") ?? "";
  const mid = params.get("mid") ?? "";
  let messages: LineMessage[];

  if (isImageAction(action)) {
    messages = await runImageAction({ userId, deps, action, messageId: mid });
  } else if (action === "file_save") {
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    const pending = activePending(user.pendingAction, now);
    if (user.pendingAction?.type === "media" && !pending) {
      await deps.files.remove?.(user.pendingAction.blobPathname);
      await deps.repo.setPending(userId, null);
    }
    if (id) {
      const asset = (await deps.repo.listAssets(userId)).find((item) => item.id === id && item.kind === "file");
      messages = [textMessage(asset ? `ไฟล์ ${asset.filename || asset.title || "นี้"} อยู่ในคลังแล้วครับ` : "ไม่พบไฟล์นี้ในคลังแล้วครับ")];
    } else if (pending?.type === "media") {
      messages = await savePendingFile(deps, userId, pending);
    } else messages = [textMessage("ไม่พบไฟล์ที่รอเลือกแล้วครับ กรุณาส่งไฟล์ใหม่อีกครั้ง")];
  } else if (action === "file_analyze") {
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    const pending = activePending(user.pendingAction, now);
    if (user.pendingAction?.type === "media" && !pending) {
      await deps.files.remove?.(user.pendingAction.blobPathname);
      await deps.repo.setPending(userId, null);
    }
    if (id) messages = await analyzeStoredFile(deps, userId, id);
    else if (pending?.type === "media") {
      const result = await analyzePendingFile(deps, userId, pending);
      messages = result.messages;
      if (result.completed) await deps.repo.setPending(userId, null);
    } else messages = [textMessage("ไม่พบไฟล์ที่รอวิเคราะห์แล้วครับ กรุณาส่งไฟล์ใหม่อีกครั้ง")];
  } else if (action === "done" && id) {
    const result = await markDone(deps.repo, id, userId, now);
    messages = [textMessage(doneReply(result))];
  } else if (action === "snooze" && id) {
    const result = await snoozeReminder(deps.repo, id, userId, now);
    messages =
      result.ok && result.kind === "snoozed" && result.reminder.nextFireAt
        ? [textMessage(`เลื่อน "${result.reminder.text}" ไปอีก 1 ชั่วโมงครับ\n${formatBkk(result.reminder.nextFireAt)}`)]
        : [textMessage("ไม่เจอเตือนนี้แล้วครับ")];
  } else if (action === "wipe_yes") {
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    const pending = activePending(user.pendingAction, now);
    if (pending?.type !== "wipe") messages = [textMessage("ไม่มีรายการรอยืนยันแล้วครับ พิมพ์ \"ลบข้อมูลทั้งหมด\" อีกครั้งนะครับ")];
    else messages = await wipeUserData(deps, userId);
  } else if (action === "wipe_no") {
    await deps.repo.setPending(userId, null);
    messages = [textMessage("ยกเลิกการลบแล้วครับ ข้อมูลยังอยู่ครบ")];
  } else {
    messages = [textMessage("ตุ๋ยดุ้ยไม่เข้าใจปุ่มนี้ครับ")];
  }

  await remember(deps, userId, data, messages);
  return messages;
}

function doneReply(result: Awaited<ReturnType<typeof markDone>>): string {
  if (!result.ok || result.kind !== "done") return "ไม่เจอเตือนนี้แล้วครับ";
  if (result.recurring) return `เรียบร้อยครับ รอบนี้ของ "${result.reminder.text}" จบแล้ว`;
  return `เรียบร้อยครับ ปิดเตือน "${result.reminder.text}" แล้ว`;
}

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

export async function handleAudio(
  userId: string,
  input: { messageId?: string; bytes: Uint8Array; contentType: string; duration?: number },
  deps: BotDeps,
): Promise<LineMessage[]> {
  if (input.bytes.byteLength === 0) return [textMessage("ไฟล์เสียงว่างเปล่าครับ ลองส่งใหม่อีกครั้งนะครับ")];
  if (input.bytes.byteLength > MAX_AUDIO_BYTES) {
    return [textMessage("ไฟล์เสียงใหญ่เกินไปครับ รองรับไฟล์ไม่เกิน 20 MB")];
  }
  if (!deps.ai.enabled || !deps.ai.transcribeAudio) {
    return [textMessage("ตอนนี้ระบบถอดเสียงยังไม่พร้อมครับ ลองส่งข้อความแทนก่อนได้เลย")];
  }
  const contentType = input.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!contentType.startsWith("audio/") && contentType !== "application/octet-stream") {
    return [textMessage("ไฟล์นี้ไม่ใช่รูปแบบเสียงที่รองรับครับ")];
  }

  try {
    const transcript = (await deps.ai.transcribeAudio({
      mimeType: contentType.startsWith("audio/") ? contentType : "audio/mp4",
      bytes: input.bytes,
    })).trim().slice(0, 4000);
    if (!transcript) return [textMessage("ฟังเสียงนี้ไม่ชัดครับ ลองอัดเสียงใหม่หรือพิมพ์ข้อความแทนได้เลย")];
    const response = await handleText(userId, transcript, deps, { includeOptionalSticker: false });
    return [textMessage(`ได้ยินว่า: ${transcript.slice(0, 1000)}`), ...response];
  } catch (error) {
    console.error("audio transcription failed", error instanceof Error ? error.message : error);
    return [textMessage("ถอดเสียงไม่สำเร็จครับ ลองส่งใหม่อีกครั้งนะครับ")];
  }
}

export async function handleImage(
  userId: string,
  input: { messageId?: string; bytes: Uint8Array; contentType: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  if (user.pendingAction?.type === "media") {
    await deps.files.remove?.(user.pendingAction.blobPathname);
    await deps.repo.setPending(userId, null);
  }
  const messages = await stageIncomingImage(userId, input, deps);
  await remember(deps, userId, "[รูป]", messages);
  return messages;
}

async function analyzeStoredFile(deps: BotDeps, userId: string, assetId: string): Promise<LineMessage[]> {
  const asset = (await deps.repo.listAssets(userId)).find((item) => item.id === assetId && item.kind === "file");
  if (!asset?.blobUrl) return [textMessage("ไม่พบไฟล์หรือไม่สามารถเปิดไฟล์จากคลังได้ครับ")];
  if (!deps.ai.enabled) return [textMessage("ไฟล์เก็บอยู่ในคลังแล้วครับ แต่ยังวิเคราะห์ไม่ได้เพราะยังไม่ได้ตั้งค่า AI")];
  try {
    const response = await fetch(asset.blobUrl);
    if (!response.ok) return [textMessage("เปิดไฟล์จากคลังไม่สำเร็จครับ ลองส่งไฟล์นี้ใหม่อีกครั้งนะครับ")];
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = asset.mimeType || response.headers.get("content-type") || "application/octet-stream";
    const filename = asset.filename || asset.title || "file";
    const read = await readDocument(filename, bytes, contentType);
    if (read.text.trim().length < MIN_EXTRACTED_TEXT && !(read.kind === "pdf" && bytes.byteLength <= 7_000_000)) {
      const fallback = read.text.trim().slice(0, 1200);
      return [textMessage(fallback ? `อ่านข้อความจากไฟล์ได้บางส่วนครับ\n${fallback}` : "อ่านเนื้อหาไฟล์นี้ไม่ได้ครับ รองรับข้อความ PDF และ Word")];
    }
    const summary = await deps.ai.summarizeDocument({
      filename,
      text: read.text,
      pdfBytes: read.kind === "pdf" && read.text.trim().length < MIN_EXTRACTED_TEXT ? bytes : undefined,
    });
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    return [textMessage(`วิเคราะห์ไฟล์ ${filename} เรียบร้อยครับ\n${enforceMaleVoice(summary, user.tone)}`)];
  } catch (error) {
    console.error("stored file analysis failed", error instanceof Error ? error.message : error);
    return [textMessage("วิเคราะห์ไฟล์ไม่สำเร็จครับ ลองอีกครั้งภายหลังนะครับ")];
  }
}

function fileChoices() {
  return [
    { label: "เก็บเข้าคลัง", data: "action=file_save", displayText: "เก็บเข้าคลัง" },
    { label: "วิเคราะห์ไฟล์", data: "action=file_analyze", displayText: "วิเคราะห์ไฟล์" },
  ];
}

function classifyFileChoice(raw: string): "save" | "analyze" | null {
  const key = raw.toLowerCase().replace(/[\s.!?？。]+/gu, "");
  if (["เก็บเข้าคลัง", "เก็บไฟล์", "เก็บ", "บันทึก", "เซฟ", "save"].includes(key)) return "save";
  if (["วิเคราะห์ไฟล์", "วิเคราะห์", "อ่านไฟล์", "สรุปไฟล์", "อ่าน", "วิเคราะห์เอกสาร", "analyze"].includes(key)) return "analyze";
  return null;
}

async function savePendingFile(deps: BotDeps, userId: string, pending: Extract<PendingAction, { type: "media" }>): Promise<LineMessage[]> {
  await deps.repo.addAsset({
    lineUserId: userId,
    kind: "file",
    title: pending.filename,
    filename: pending.filename,
    mimeType: pending.mimeType,
    summary: "ไฟล์จาก LINE",
    extractedText: null,
    blobUrl: pending.blobUrl,
    blobPathname: pending.blobPathname,
    lineMessageId: pending.messageId,
  });
  await deps.repo.setPending(userId, null);
  return [textMessage(`เก็บไฟล์ ${pending.filename} เข้าคลังเรียบร้อยครับ เปิดดูได้จากเมนูคลัง`)];
}

async function analyzePendingFile(
  deps: BotDeps,
  userId: string,
  pending: Extract<PendingAction, { type: "media" }>,
): Promise<{ messages: LineMessage[]; completed: boolean }> {
  if (!deps.ai.enabled) return { messages: [textMessage("ยังวิเคราะห์ไฟล์ไม่ได้ครับ เพราะยังไม่ได้ตั้งค่า AI")], completed: false };
  try {
    let bytes: Uint8Array | null = null;
    let contentType = pending.mimeType || "application/octet-stream";
    if (pending.blobUrl) {
      const response = await fetch(pending.blobUrl);
      if (response.ok) {
        bytes = new Uint8Array(await response.arrayBuffer());
        contentType = response.headers.get("content-type") || contentType;
      }
    }
    if ((!bytes || bytes.byteLength === 0) && pending.messageId) {
      const content = await deps.line.getMessageContent(pending.messageId);
      if (content.data.byteLength > 0) {
        bytes = content.data;
        contentType = content.contentType || contentType;
      }
    }
    if (!bytes?.byteLength) return { messages: [textMessage("เปิดไฟล์ที่รอวิเคราะห์ไม่สำเร็จครับ ลองส่งไฟล์ใหม่อีกครั้ง")], completed: false };
    const read = await readDocument(pending.filename, bytes, contentType);
    if (read.text.trim().length < MIN_EXTRACTED_TEXT && !(read.kind === "pdf" && bytes.byteLength <= 7_000_000)) {
      const fallback = read.text.trim().slice(0, 1200);
      return {
        messages: [textMessage(fallback ? `อ่านข้อความจากไฟล์ได้บางส่วนครับ\n${fallback}` : "อ่านไฟล์นี้ไม่ได้ครับ รองรับข้อความ PDF และ Word")],
        completed: false,
      };
    }
    const summary = await deps.ai.summarizeDocument({
      filename: pending.filename,
      text: read.text,
      pdfBytes: read.kind === "pdf" && read.text.trim().length < MIN_EXTRACTED_TEXT ? bytes : undefined,
    });
    const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
    if (pending.blobPathname) await deps.files.remove?.(pending.blobPathname);
    return { messages: [textMessage(`วิเคราะห์ไฟล์ ${pending.filename} เรียบร้อยครับ\n${enforceMaleVoice(summary, user.tone)}`)], completed: true };
  } catch (error) {
    console.error("pending file analysis failed", error instanceof Error ? error.message : error);
    return { messages: [textMessage("วิเคราะห์ไฟล์ไม่สำเร็จครับ ลองอีกครั้งภายหลังนะครับ")], completed: false };
  }
}

async function handlePendingFileChoice(
  userId: string,
  text: string,
  pending: Extract<PendingAction, { type: "media" }>,
  deps: BotDeps,
): Promise<LineMessage[]> {
  const choice = classifyFileChoice(text);
  if (choice === "save") return savePendingFile(deps, userId, pending);
  if (choice === "analyze") {
    const result = await analyzePendingFile(deps, userId, pending);
    if (result.completed) await deps.repo.setPending(userId, null);
    return result.messages;
  }
  return [textWithPostbacks(`ได้รับไฟล์ ${pending.filename} แล้วครับ กรุณาเลือกก่อนว่าจะเก็บเข้าคลังหรือวิเคราะห์ไฟล์`, fileChoices())];
}

export async function handleFile(
  userId: string,
  input: { messageId?: string; filename: string; bytes: Uint8Array; contentType: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  if (user.pendingAction?.type === "media") {
    await deps.files.remove?.(user.pendingAction.blobPathname);
    await deps.repo.setPending(userId, null);
  }
  const previousImage = await deps.repo.getPendingImage(userId);
  if (previousImage?.blobPathname) await deps.files.remove?.(previousImage.blobPathname);
  if (previousImage) await deps.repo.clearPendingImage(userId, previousImage.lineMessageId);
  const stored = await deps.files.save({
    userId,
    filename: input.filename,
    bytes: input.bytes,
    contentType: input.contentType || "application/octet-stream",
  });
  if (!stored.stored || !stored.pathname) {
    if (stored.reason === "storage_full") {
      return [textMessage("พื้นที่จัดเก็บเต็มแล้วครับ (9.5 GB) ไม่สามารถรับไฟล์เพิ่มได้ กรุณาลบไฟล์เก่าก่อนแล้วลองใหม่ครับ")];
    }
    if (stored.reason === "storage_check_failed") {
      return [textMessage("ตอนนี้ตรวจสอบพื้นที่จัดเก็บไม่ได้ครับ เพื่อป้องกันค่าใช้จ่าย ระบบจึงระงับการอัปโหลดชั่วคราว ลองใหม่ภายหลังครับ")];
    }
    console.error("file staging upload failed: Cloudflare R2 storage is unavailable");
    return [textMessage(`รับไฟล์ ${input.filename} ไว้ชั่วคราวไม่สำเร็จครับ ระบบ Cloudflare R2 ยังไม่พร้อม ไฟล์ยังไม่ได้ถูกเก็บเข้าคลังหรือวิเคราะห์ กรุณาลองส่งใหม่ภายหลังครับ`)];
  }
  const pending: PendingAction = {
    type: "media",
    mediaKind: "file",
    messageId: input.messageId ?? null,
    filename: input.filename,
    mimeType: input.contentType || "application/octet-stream",
    blobUrl: stored.url,
    blobPathname: stored.pathname,
    expiresAt: expires(deps.now()),
  };
  await deps.repo.setPending(userId, pending);
  const messages = [textWithPostbacks(
    `ได้รับไฟล์ ${input.filename} แล้วครับ ต้องการให้ทำอะไรกับไฟล์นี้ครับ?`,
    fileChoices(),
  )];
  await remember(deps, userId, `[ไฟล์รอเลือก] ${input.filename}`, messages);
  return messages;
}

import type { BotDeps } from "@/src/bot/types";
import type { PendingImageRecord, TalkTone } from "@/src/db/types";
import { savedFileSuffix } from "@/src/files/names";
import { removeStoredFiles } from "@/src/files/vault";
import { textMessage, textWithPostbacks } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";
import { voiced } from "@/src/bot/persona";
import { detectIntent } from "@/src/bot/intent";
import { describeReminder } from "@/src/reminders/format";
import { normalizeUtterance, parseReminder, type ParseReminderResult } from "@/src/reminders/parse";

export const IMAGE_FOLLOWUP_MS = 10 * 60 * 1000;
const MAX_IMAGE_BYTES = 4_500_000;

export type ImageAction = "img_save" | "img_analyze" | "img_remind" | "img_dismiss";
export type ImageFollowUp = "save" | "analyze" | "remind" | "dismiss";

const SAVE = new Set([
  "เก็บไว้ในคลัง",
  "เก็บไว้",
  "เก็บเลย",
  "เก็บ",
  "เก็บรูป",
  "เก็บรูปนี้",
  "บันทึก",
  "บันทึกไว้",
  "บันทึกรูป",
  "บันทึกรูปนี้",
  "เซฟ",
  "เซฟรูป",
  "เซฟรูปนี้",
  "save",
]);

const DISMISS = new Set([
  "ไม่เก็บ",
  "ไม่เอา",
  "ไม่ต้องเก็บ",
  "แค่ส่งดู",
  "ไม่เก็บแค่ส่งดู",
  "ไม่เก็บ/แค่ส่งดู",
  "ไม่บันทึก",
  "ข้าม",
  "ไม่เอาแล้ว",
  "แค่ดูก็ได้",
]);

const REMIND = new Set(["ตั้งเตือนจากรูป", "ตั้งเตือนจากรูปนี้", "เตือนจากรูป", "เตือนจากรูปนี้", "ตั้งเตือนจากภาพ", "เตือนจากภาพ"]);

const BARE_ANALYZE = new Set([
  "วิเคราะห์",
  "วิเคราะห์รูป",
  "วิเคราะห์รูปนี้",
  "อ่าน",
  "อ่านรูป",
  "อ่านรูปนี้",
  "แปล",
  "แปลรูป",
  "แปลรูปนี้",
  "สรุป",
  "สรุปรูป",
  "สรุปรูปนี้",
  "รูปนี้คืออะไร",
  "ภาพนี้คืออะไร",
  "รูปนี้คือ",
  "นี่คืออะไร",
  "อันนี้คืออะไร",
  "นี่อะไร",
  "อันนี้อะไร",
  "ช่วยดูรูป",
  "ดูรูปนี้",
]);

export const IMAGE_ANALYZE_PROMPT =
  "อธิบายภาพนี้เป็นภาษาไทยให้อ่านง่าย อ่านข้อความในภาพ วันที่ และตัวเลข ห้ามบอกว่าเก็บเข้าคลังหรือจดโน้ตแล้ว";

export const IMAGE_REMIND_PROMPT =
  'อ่านภาพนี้เป็นภาษาไทย ถ้ามีนัดหมาย บิล วันครบกำหนด หรือเวลาที่ควรเตือน ให้ตอบบรรทัดเดียวขึ้นต้นด้วย "เตือน" ตามด้วยเรื่องและวันเวลาที่อ่านได้ เช่น "เตือนจ่ายค่าไฟ พรุ่งนี้เช้า" ถ้ามีแค่วันที่ไม่มีเวลา ให้ตอบ "เตือน <เรื่อง> <วันที่>" ถ้าไม่มีวันนัดหรือกำหนดเลย ให้ตอบว่า "ไม่มีนัด"';

export function imagePostbackData(action: ImageAction, messageId: string): string {
  return `action=${action}&mid=${encodeURIComponent(messageId)}`;
}

export function isImageAction(value: string): value is ImageAction {
  return value === "img_save" || value === "img_analyze" || value === "img_remind" || value === "img_dismiss";
}

function safeMessageId(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(trimmed)) return null;
  return trimmed;
}

export function softenImageText(raw: string): string {
  let text = normalizeUtterance(raw)
    .replace(/[?？!！.。~～]+/g, " ")
    .replace(/\s+/g, "")
    .replace(/^(?:ตุ๋ยดุ้ย)?(?:ช่วย)?/, "");
  for (let i = 0; i < 6; i += 1) {
    const next = text.replace(
      /(?:นะคะ|นะครับ|ได้ไหม|ได้มั้ย|ค่ะ|คะ|ครับ|หน่อย|เลย|ว่ะ|เว้ย|จ้า|จ้ะ|นะ|ไหม|มั้ย|ด้วย|ให้|กู|มึง|ได้|ที|ดิ)$/u,
      "",
    );
    if (next === text) break;
    text = next;
  }
  return text;
}

export function classifyImageFollowUp(raw: string): ImageFollowUp | null {
  const key = softenImageText(raw);
  if (!key) return null;
  if (DISMISS.has(key)) return "dismiss";
  if (REMIND.has(key)) return "remind";
  if (SAVE.has(key)) return "save";
  if (BARE_ANALYZE.has(key)) return "analyze";
  if (key.length <= 160 && /รูปนี้|ภาพนี้|ในรูป|ในภาพ|ข้อความในรูป|ข้อความในภาพ/.test(key)) return "analyze";
  return null;
}

export function imageAnalyzeInstruction(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const key = softenImageText(raw);
  if (!key || BARE_ANALYZE.has(key) || SAVE.has(key) || DISMISS.has(key) || REMIND.has(key)) return undefined;
  return raw.trim().slice(0, 500);
}

function imageChoices(messageId: string, saveOnly = false) {
  const save = {
    label: "เก็บไว้ในคลัง",
    data: imagePostbackData("img_save", messageId),
    displayText: "เก็บไว้ในคลัง",
  };
  if (saveOnly) {
    return [
      save,
      { label: "ไม่เก็บ / แค่ส่งดู", data: imagePostbackData("img_dismiss", messageId), displayText: "ไม่เก็บ" },
    ];
  }
  return [
    save,
    { label: "วิเคราะห์รูปนี้", data: imagePostbackData("img_analyze", messageId), displayText: "วิเคราะห์รูปนี้" },
    { label: "ตั้งเตือนจากรูป", data: imagePostbackData("img_remind", messageId), displayText: "ตั้งเตือนจากรูป" },
    { label: "ไม่เก็บ / แค่ส่งดู", data: imagePostbackData("img_dismiss", messageId), displayText: "ไม่เก็บ" },
  ];
}

function askText(tone: TalkTone, nickname?: string | null): string {
  const name = nickname?.trim();
  const who = name ? `${name} ` : "";
  return voiced(
    tone,
    `ได้รับรูปแล้วค่ะ ${who}จะให้เก็บไว้ในคลัง วิเคราะห์รูป ตั้งเตือนจากรูป หรือแค่ส่งมาให้ดูคะ`,
    `ได้รูปแล้วนะ ${who}จะให้เก็บไว้ในคลัง วิเคราะห์ ตั้งเตือนจากรูป หรือแค่ส่งมาให้ดู`,
    `เห้ย ${who}ส่งรูปมาแล้วเว้ย จะให้กูเก็บไว้ในคลัง วิเคราะห์รูปนี้ ตั้งเตือนจากรูป หรือมึงแค่ส่งมาให้ดูก็ได้`,
  );
}

function missingText(tone: TalkTone): string {
  return voiced(tone, "ไม่เจอรูปนี้แล้วค่ะ ลองส่งใหม่อีกครั้งนะคะ", "ไม่เจอรูปนี้แล้วนะ ลองส่งใหม่ได้เลย", "ไม่เจอรูปนี้แล้วเว้ย ลองส่งใหม่ดิ");
}

function expiredText(tone: TalkTone): string {
  return voiced(
    tone,
    "โหลดรูปนี้ไม่ได้อีกแล้วค่ะ อาจหมดอายุแล้ว ลองส่งใหม่อีกครั้งนะคะ",
    "โหลดรูปนี้ไม่ได้อีกแล้วนะ อาจหมดอายุแล้ว ลองส่งใหม่ได้เลย",
    "โหลดรูปนี้ไม่ได้อีกแล้วเว้ย อาจหมดอายุแล้ว ส่งใหม่ดิ",
  );
}

async function loadUser(deps: BotDeps, userId: string) {
  return deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
}

export async function stageIncomingImage(
  userId: string,
  input: { messageId?: string; bytes: Uint8Array; contentType: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  const user = await loadUser(deps, userId);
  const previous = await deps.repo.getPendingImage(userId);
  const messageId = safeMessageId(input.messageId) ?? `staged-${deps.now().getTime()}`;
  const contentType = (input.contentType || "image/jpeg").split(";")[0]?.trim() || "image/jpeg";
  const stored = await deps.files.save({
    userId,
    filename: `image-${messageId}.jpg`,
    bytes: input.bytes,
    contentType,
  });
  await deps.repo.upsertPendingImage({
    lineUserId: userId,
    lineMessageId: messageId,
    contentType,
    blobUrl: stored.url,
    blobPathname: stored.pathname,
    createdAt: deps.now(),
  });
  if (previous && (previous.blobUrl !== stored.url || previous.blobPathname !== stored.pathname)) {
    await removeStoredFiles(deps.files, [{ url: previous.blobUrl, pathname: previous.blobPathname }]);
  }
  return [textWithPostbacks(askText(user.tone, user.nickname), imageChoices(messageId))];
}

async function bytesFromResponse(response: Response, fallbackType: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) return null;
  return { bytes, contentType: fallbackType || response.headers.get("content-type") || "image/jpeg" };
}

async function loadStagedBytes(
  deps: BotDeps,
  pending: PendingImageRecord,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (pending.blobUrl && /^https?:\/\//i.test(pending.blobUrl)) {
    try {
      const loaded = await bytesFromResponse(await fetch(pending.blobUrl), pending.contentType || "");
      if (loaded) return loaded;
    } catch (error) {
      console.error("pending image blob fetch failed", error instanceof Error ? error.message : error);
    }
  }
  if (pending.blobUrl || pending.blobPathname) {
    try {
      const opened = await deps.files.open({
        url: pending.blobUrl,
        pathname: pending.blobPathname,
        userId: pending.lineUserId,
        filename: `image-${pending.lineMessageId}.jpg`,
        contentType: pending.contentType,
      });
      if (opened?.kind === "stream") {
        const bytes = new Uint8Array(await new Response(opened.stream).arrayBuffer());
        if (bytes.byteLength > 0) return { bytes, contentType: opened.contentType || pending.contentType || "image/jpeg" };
      }
      if (opened?.kind === "redirect") {
        const loaded = await bytesFromResponse(await fetch(opened.url), pending.contentType || "");
        if (loaded) return loaded;
      }
    } catch (error) {
      console.error("pending image storage read failed", error instanceof Error ? error.message : error);
    }
  }
  try {
    const content = await deps.line.getMessageContent(pending.lineMessageId);
    if (content.data.byteLength > 0) {
      return { bytes: content.data, contentType: content.contentType || pending.contentType || "image/jpeg" };
    }
  } catch (error) {
    console.error("pending image download failed", error instanceof Error ? error.message : error);
  }
  return null;
}

function reminderFromImage(text: string, now: Date): ParseReminderResult {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed || /ไม่มีนัด|ไม่พบนัด|ไม่มีวัน/.test(trimmed)) return { kind: "none" };
  const line =
    trimmed
      .split(/\n+/)
      .map((part) => part.trim())
      .find((part) => part.startsWith("เตือน") || /พรุ่งนี้|วันนี้|วันที่|โมง|ทุ่ม|นัด/.test(part)) ?? trimmed;
  const parsed = parseReminder(line.slice(0, 300), now);
  if (parsed.kind !== "none") return parsed;
  if (!line.startsWith("เตือน")) {
    const withCue = parseReminder(`เตือน${line}`.slice(0, 300), now);
    if (withCue.kind !== "none") return withCue;
  }
  return { kind: "none" };
}

async function resolvePending(
  deps: BotDeps,
  userId: string,
  messageId: string,
): Promise<{ pending: PendingImageRecord | null; tone: TalkTone; missing: LineMessage[] }> {
  const user = await loadUser(deps, userId);
  const current = await deps.repo.getPendingImage(userId);
  if (!current || current.lineMessageId !== messageId) {
    return { pending: null, tone: user.tone, missing: [textMessage(missingText(user.tone))] };
  }
  return { pending: current, tone: user.tone, missing: [] };
}

export async function runImageAction(input: {
  userId: string;
  deps: BotDeps;
  action: ImageAction;
  messageId?: string;
  instruction?: string;
}): Promise<LineMessage[]> {
  const requested = input.messageId?.trim() ?? "";
  const explicit = requested ? safeMessageId(requested) : null;
  if (requested && !explicit) {
    const user = await loadUser(input.deps, input.userId);
    return [textMessage(missingText(user.tone))];
  }
  const current = await input.deps.repo.getPendingImage(input.userId);
  const messageId = explicit || current?.lineMessageId || "";
  if (!messageId) {
    const user = await loadUser(input.deps, input.userId);
    if (input.action === "img_save" && requested) {
      const existing = await input.deps.repo.findImageAssetByMessage(input.userId, requested);
      if (existing) return [textMessage(alreadySavedText(user.tone))];
    }
    return [textMessage(missingText(user.tone))];
  }

  if (input.action === "img_save") {
    const existing = await input.deps.repo.findImageAssetByMessage(input.userId, messageId);
    if (existing) {
      await input.deps.repo.clearPendingImage(input.userId, messageId);
      const user = await loadUser(input.deps, input.userId);
      return [textMessage(alreadySavedText(user.tone))];
    }
  }

  const resolved = await resolvePending(input.deps, input.userId, messageId);
  if (!resolved.pending) {
    if (input.action === "img_save") {
      const existing = await input.deps.repo.findImageAssetByMessage(input.userId, messageId);
      if (existing) return [textMessage(alreadySavedText(resolved.tone))];
    }
    return resolved.missing;
  }

  const tone = resolved.tone;
  const pending = resolved.pending;

  if (input.action === "img_dismiss") {
    await removeStoredFiles(input.deps.files, [{ url: pending.blobUrl, pathname: pending.blobPathname }]);
    await input.deps.repo.clearPendingImage(input.userId, messageId);
    return [
      textMessage(
        voiced(tone, "ได้ค่ะ ไม่เก็บรูปนี้แล้วนะคะ", "ได้เลยนะ ไม่เก็บรูปนี้แล้ว", "โอเค ไม่เก็บแล้วเว้ย ส่งมาให้กูดูเฉยๆ"),
      ),
    ];
  }

  const loaded = await loadStagedBytes(input.deps, pending);
  if (!loaded) return [textMessage(expiredText(tone))];

  if (input.action === "img_analyze") {
    if (!input.deps.ai.enabled) {
      return [
        textWithPostbacks(
          voiced(
            tone,
            "ยังอ่านรูปนี้ไม่ได้ค่ะ เพราะยังไม่ได้ตั้งค่า AI",
            "ยังอ่านรูปนี้ไม่ได้นะ เพราะยังไม่ได้ตั้งค่า AI",
            "กูยังอ่านรูปนี้ไม่ได้เว้ย เพราะยังไม่ได้ตั้ง AI",
          ),
          imageChoices(messageId, true),
        ),
      ];
    }
    const summary = await describeFor(input.deps, loaded, analyzePrompt(input.instruction), tone, "analyze");
    if (!summary) {
      return [
        textWithPostbacks(
          voiced(tone, "อ่านรูปไม่สำเร็จค่ะ ลองใหม่อีกครั้งนะคะ", "อ่านรูปไม่สำเร็จนะ ลองใหม่อีกที", "กูอ่านรูปไม่สำเร็จเว้ย ลองใหม่อีกทีดิ"),
          imageChoices(messageId, true),
        ),
      ];
    }
    const lead = voiced(
      tone,
      "ดูรูปให้แล้วค่ะ ยังไม่ได้เก็บเข้าคลังนะคะ",
      "ดูรูปให้แล้วนะ ยังไม่ได้เก็บเข้าคลัง",
      "กูดูรูปให้แล้วนะเว้ย ยังไม่ได้เก็บเข้าคลัง",
    );
    return [textWithPostbacks(`${lead}\n${summary}`, imageChoices(messageId, true))];
  }

  if (input.action === "img_remind") {
    return remindFromImage(input.deps, input.userId, pending.lineMessageId, loaded, tone);
  }

  return saveImage(input.deps, input.userId, pending, loaded, tone);
}

function alreadySavedText(tone: TalkTone): string {
  return voiced(
    tone,
    "เก็บรูปนี้ไว้ในคลังแล้วค่ะ ไม่ได้บันทึกซ้ำ",
    "เก็บรูปนี้ไว้ในคลังแล้วนะ ไม่ได้บันทึกซ้ำ",
    "รูปนี้เข้าคลังไปแล้วเว้ย ไม่ได้บันทึกซ้ำ",
  );
}

function analyzePrompt(instruction: string | undefined): string {
  const extra = imageAnalyzeInstruction(instruction);
  if (!extra) return IMAGE_ANALYZE_PROMPT;
  return `${IMAGE_ANALYZE_PROMPT}\nคำถามจากผู้ใช้: ${extra}\nตอบคำถามนี้จากภาพโดยตรง`;
}

async function describeFor(
  deps: BotDeps,
  loaded: { bytes: Uint8Array; contentType: string },
  prompt: string,
  tone: TalkTone,
  kind: "analyze" | "save" | "remind",
): Promise<string | null> {
  if (!deps.ai.enabled) {
    if (kind === "save") {
      return voiced(
        tone,
        "เก็บรูปไว้แล้วค่ะ ยังอ่านเนื้อหาไม่ได้เพราะยังไม่ได้ตั้งค่า AI",
        "เก็บรูปไว้แล้วนะ ยังอ่านเนื้อหาไม่ได้เพราะยังไม่ได้ตั้งค่า AI",
        "เก็บรูปไว้แล้วนะเว้ย แต่อ่านเนื้อหาไม่ได้เพราะยังไม่ได้ตั้ง AI",
      );
    }
    return null;
  }
  if (loaded.bytes.byteLength > MAX_IMAGE_BYTES) {
    if (kind === "save") {
      return voiced(
        tone,
        "เก็บรูปไว้แล้วค่ะ ไฟล์ใหญ่ไปหน่อยเลยยังไม่สรุปเนื้อหา",
        "เก็บรูปไว้แล้วนะ ไฟล์ใหญ่ไปหน่อยเลยยังไม่สรุปเนื้อหา",
        "เก็บรูปไว้แล้วนะเว้ย แต่ไฟล์ใหญ่ไป ยังไม่สรุปเนื้อหา",
      );
    }
    return null;
  }
  try {
    return await deps.ai.describeImage({ mimeType: loaded.contentType || "image/jpeg", bytes: loaded.bytes, prompt });
  } catch (error) {
    console.error("image describe failed", error instanceof Error ? error.message : error);
    if (kind === "save") {
      return voiced(tone, "เก็บรูปไว้แล้วค่ะ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะเว้ย แต่สรุปไม่สำเร็จ");
    }
    return null;
  }
}

async function saveImage(
  deps: BotDeps,
  userId: string,
  pending: PendingImageRecord,
  loaded: { bytes: Uint8Array; contentType: string },
  tone: TalkTone,
): Promise<LineMessage[]> {
  const summary =
    (await describeFor(deps, loaded, "", tone, "save")) ??
    voiced(tone, "เก็บรูปไว้แล้วค่ะ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะเว้ย แต่สรุปไม่สำเร็จ");
  const filename = `image-${pending.lineMessageId}.jpg`;
  const { asset, created } = await deps.repo.addImageAsset({
    lineUserId: userId,
    kind: "image",
    title: summary.slice(0, 80),
    filename,
    mimeType: loaded.contentType,
    summary,
    blobUrl: pending.blobUrl,
    blobPathname: pending.blobPathname,
    lineMessageId: pending.lineMessageId,
  });
  await deps.repo.clearPendingImage(userId, pending.lineMessageId);
  if (!created) return [textMessage(alreadySavedText(tone))];
  const lead = voiced(tone, "เก็บรูปเข้าคลังแล้วค่ะ", "เก็บรูปเข้าคลังแล้วนะ", "จัดไป เก็บรูปเข้าคลังแล้วเว้ย");
  const hint = asset.blobUrl?.startsWith("r2://")
    ? `\n${voiced(tone, "เปิดดูไฟล์ได้ในแอปค่ะ", "เปิดดูไฟล์ได้ในแอปนะ", "เปิดดูไฟล์ได้ในแอปเว้ย")}`
    : savedFileSuffix(asset.blobUrl);
  return [textMessage(`${lead}\n${summary}${hint}`)];
}

async function remindFromImage(
  deps: BotDeps,
  userId: string,
  messageId: string,
  loaded: { bytes: Uint8Array; contentType: string },
  tone: TalkTone,
): Promise<LineMessage[]> {
  const follow = imageChoices(messageId, true);
  if (!deps.ai.enabled || loaded.bytes.byteLength > MAX_IMAGE_BYTES) {
    return [
      textWithPostbacks(
        voiced(
          tone,
          "ยังอ่านวันนัดจากรูปนี้ไม่ได้ค่ะ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
          "ยังอ่านวันนัดจากรูปนี้ไม่ได้นะ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
          "กูยังอ่านวันนัดจากรูปนี้ไม่ได้เว้ย อยากให้เตือนพิมพ์เรื่องกับเวลามา เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
        ),
        follow,
      ),
    ];
  }
  let reading: string | null;
  try {
    reading = await deps.ai.describeImage({
      mimeType: loaded.contentType || "image/jpeg",
      bytes: loaded.bytes,
      prompt: IMAGE_REMIND_PROMPT,
    });
  } catch (error) {
    console.error("image reminder read failed", error instanceof Error ? error.message : error);
    reading = null;
  }
  if (!reading) {
    return [
      textWithPostbacks(
        voiced(tone, "อ่านรูปเพื่อตั้งเตือนไม่สำเร็จค่ะ ลองใหม่อีกครั้งนะคะ", "อ่านรูปเพื่อตั้งเตือนไม่สำเร็จนะ ลองใหม่ได้เลย", "กูอ่านรูปเพื่อตั้งเตือนไม่สำเร็จเว้ย ลองใหม่ดิ"),
        follow,
      ),
    ];
  }
  const parsed = reminderFromImage(reading, deps.now());
  if (parsed.kind === "ok") {
    const reminder = await deps.repo.addReminder({
      lineUserId: userId,
      text: parsed.draft.text,
      nextFireAt: parsed.draft.nextFireAt,
      recurrence: parsed.draft.recurrence,
      hour: parsed.draft.hour,
      minute: parsed.draft.minute,
      weekday: parsed.draft.weekday,
      dayOfMonth: parsed.draft.dayOfMonth,
      urgent: parsed.draft.urgent,
    });
    const lead = voiced(tone, "ตั้งเตือนจากรูปให้แล้วค่ะ", "ตั้งเตือนจากรูปให้แล้วนะ", "จัดไป ตั้งเตือนจากรูปให้แล้วเว้ย");
    return [textWithPostbacks(`${lead}\n${reminder.text}\n${describeReminder(reminder)}`, follow)];
  }
  if (parsed.kind === "needs_time") {
    const task = parsed.text || "เรื่องในรูป";
    return [
      textWithPostbacks(
        voiced(
          tone,
          `ในรูปเจอเรื่อง "${task}" แต่ยังไม่มีเวลาชัดค่ะ พิมพ์ใหม่แบบสั้นได้เลย เช่น เตือน ${task} พรุ่งนี้เช้า`,
          `ในรูปเจอเรื่อง "${task}" แต่ยังไม่มีเวลาชัดนะ พิมพ์ใหม่แบบสั้นได้เลย เช่น เตือน ${task} พรุ่งนี้เช้า`,
          `ในรูปมีเรื่อง "${task}" แต่ยังไม่มีเวลาเว้ย พิมพ์มาใหม่ เช่น เตือน ${task} พรุ่งนี้เช้า`,
        ),
        follow,
      ),
    ];
  }
  return [
    textWithPostbacks(
      voiced(
        tone,
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดค่ะ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดนะ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดเว้ย อยากให้เตือนพิมพ์เรื่องกับเวลามา เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
      ),
      follow,
    ),
  ];
}

/** Natural reply while a recent image is waiting. Null lets the normal command/chat path run. */
export async function consumePendingImageText(userId: string, text: string, deps: BotDeps): Promise<LineMessage[] | null> {
  const now = deps.now();
  const pending = await deps.repo.getPendingImage(userId);
  if (!pending) return null;
  if (now.getTime() - pending.createdAt.getTime() > IMAGE_FOLLOWUP_MS) {
    await deps.repo.clearPendingImage(userId);
    return null;
  }
  const follow = classifyImageFollowUp(text);
  if (follow) {
    const action: ImageAction =
      follow === "save" ? "img_save" : follow === "analyze" ? "img_analyze" : follow === "remind" ? "img_remind" : "img_dismiss";
    return runImageAction({
      userId,
      deps,
      action,
      messageId: pending.lineMessageId,
      instruction: text,
    });
  }
  if (detectIntent(text, now).type !== "chat") {
    await deps.repo.clearPendingImage(userId);
  }
  return null;
}

import type { BotDeps } from "@/src/bot/types";
import type { PendingImageRecord, TalkTone } from "@/src/db/types";
import { imageMessage, linkCard, textMessage, textWithPostbacks } from "@/src/line/messages";
import {
  ImageGenerationError,
  ImagePreparationError,
  generateAndStoreImageDetailed,
  isImageWorkerConfigured,
} from "@/src/image-generation/client";
import { buildLineImageUrls } from "@/src/image-generation/line-delivery";
import type { LineImageReplyBuilder, StoredGeneratedImage } from "@/src/image-generation/stored";
import type { LineMessage } from "@/src/line/types";
import { enforceMaleVoice, voiced } from "@/src/bot/persona";
import { detectIntent } from "@/src/bot/intent";
import { describeReminder } from "@/src/reminders/format";
import { normalizeUtterance, parseReminder, type ParseReminderResult } from "@/src/reminders/parse";
import { parseImageGenerateCommand } from "@/src/image-generation/client";

export const IMAGE_FOLLOWUP_MS = 10 * 60 * 1000;
const MAX_IMAGE_BYTES = 4_500_000;

export type ImageAction = "img_save" | "img_analyze" | "img_remind" | "img_dismiss" | "img_edit";
export type ImageFollowUp = "save" | "analyze" | "remind" | "dismiss" | "edit";

const SAVE = new Set([
  "เก็บไว้ในคลัง",
  "เก็บเข้าคลัง",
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
  "วิเคราะห์ภาพนี้แล้วตอบเป็นภาษาไทยแบบคนคุยกันจริง ๆ ไม่ต้องขึ้นต้นว่า ตุ๋ยดุ้ยมาแล้วครับ หรือทวนคำสั่งผู้ใช้ ไม่ต้องบรรยายเกินจำเป็น บอกสิ่งที่เห็นอย่างตรงไปตรงมา อ่านข้อความ วันที่ และตัวเลขเท่าที่เห็นจริง ถ้าไม่มีข้อความให้บอกสั้น ๆ เฉพาะเมื่อเกี่ยวข้อง ห้ามเดารายละเอียดที่มองไม่ชัด ห้ามใส่คำลงท้ายหรือสรรพนามที่ขัดกับสไตล์การคุยของผู้ใช้ และห้ามบอกว่าเก็บเข้าคลังหรือจดโน้ตแล้ว";

const IMAGE_FACT_LOOKUP_PATTERN = /(ที่ไหน|ประเทศ|เมือง|จังหวัด|สถานที่|ถ่ายที่|ถ่ายจาก|สาขา|ร้าน|แบรนด์|ยี่ห้อ|บริษัท|โรงแรม|ห้าง|อาคาร|ตึก|ป้ายร้าน|ชื่อร้าน|ระบุพิกัด|ประเทศอะไร|สาขาไหน|where|which country|location|branch|store|brand|company|hotel|mall)/i;

export function shouldSearchImageFacts(instruction: string | undefined): boolean {
  return Boolean(instruction?.trim() && IMAGE_FACT_LOOKUP_PATTERN.test(instruction));
}

export const IMAGE_REMIND_PROMPT =
  'อ่านภาพนี้เป็นภาษาไทย ถ้ามีนัดหมาย บิล วันครบกำหนด หรือเวลาที่ควรเตือน ให้ตอบบรรทัดเดียวขึ้นต้นด้วย "เตือน" ตามด้วยเรื่องและวันเวลาที่อ่านได้ เช่น "เตือนจ่ายค่าไฟ พรุ่งนี้เช้า" ถ้ามีแค่วันที่ไม่มีเวลา ให้ตอบ "เตือน <เรื่อง> <วันที่>" ถ้าไม่มีวันนัดหรือกำหนดเลย ให้ตอบว่า "ไม่มีนัด"';

export function imagePostbackData(action: ImageAction, messageId: string): string {
  return `action=${action}&mid=${encodeURIComponent(messageId)}`;
}

export function isImageAction(value: string): value is ImageAction {
  return value === "img_save" || value === "img_analyze" || value === "img_remind" || value === "img_dismiss" || value === "img_edit";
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

export function classifyImageFollowUp(
  raw: string,
  options: { allowEdit?: boolean } = {},
): ImageFollowUp | null {
  const key = softenImageText(raw);
  if (!key) return null;
  if (DISMISS.has(key)) return "dismiss";
  if (REMIND.has(key)) return "remind";
  if (
    SAVE.has(key) ||
    /^(?!.*(?:ไม่เก็บ|ไม่บันทึก|ไม่เอา|อย่า)).*(?:(?:เก็บ|บันทึก|เซฟ).*(?:รูป|ภาพ|คลัง|ทั้งหมด|ทุก(?:รูป|ภาพ)?)|(?:รูป|ภาพ).*(?:เข้าคลัง|ไว้ในคลัง)|เก็บทั้งหมด|เก็บทุกรูป|เก็บทุกภาพ)$/u.test(key)
  ) return "save";
  if (
    options.allowEdit !== false &&
    key.length <= 500 &&
    /(แก้รูป|แต่งรูป|ปรับรูป|แก้ภาพ|แต่งภาพ|ปรับภาพ|เปลี่ยนพื้นหลัง|ลบคน|ลบวัตถุ|เพิ่ม.*ในรูป|เพิ่ม.*ในภาพ|editimage|editthisimage)/iu.test(key)
  ) return "edit";
  if (BARE_ANALYZE.has(key)) return "analyze";
  if (key.length <= 160 && IMAGE_FACT_LOOKUP_PATTERN.test(key)) return "analyze";
  if (key.length <= 160 && /รูปนี้|ภาพนี้|ในรูป|ในภาพ|ข้อความในรูป|ข้อความในภาพ/.test(key)) return "analyze";
  return null;
}

/**
 * Natural edit instruction without the word "แก้รูป", used only while this user has a waiting photo
 * (or replied to one of their own photos). Deterministic rules; returns false for anything that
 * looks like a question, reminder, note, memory, search, sticker, new-image or ordinary chat message.
 */
export function isNaturalImageEditInstruction(raw: string): boolean {
  const text = normalizeUtterance(raw).replace(/\s+/g, " ").trim();
  if (!text || text.length > 200) return false;
  const compact = text.replace(/\s+/g, "");
  // Questions and lookups.
  if (/[?？]/.test(text)) return false;
  if (/(อะไร|ทำไม|ที่ไหน|ยังไง|อย่างไร|เท่าไหร่|เท่าไร|กี่โมง|ใคร|เมื่อไหร่|เมื่อไร|หรือเปล่า|รึเปล่า|หรือยัง|ใช่ไหม|ใช่มั้ย|ไหมครับ|มั้ยครับ|ไหมคะ)/u.test(compact)) return false;
  if (/(ไหม|มั้ย)$/u.test(softenImageText(text))) return false;
  // Existing commands keep priority.
  if (/^(?:ขอบคุณ|สวัสดี|หวัดดี)/u.test(compact)) return false;
  if (/(เตือน|นัดหมาย|ปลุก|โน้ต|จด|บันทึก|ความจำ|จำไว้|จำหน่อย|ค้นหา|หารูป|หาไฟล์|สติกเกอร์|สติ๊กเกอร์)/u.test(compact)) return false;
  if (parseImageGenerateCommand(text)) return false;
  if (/^(?:ช่วย)?(?:สร้าง|วาด|ออกแบบ)(?:รูป|ภาพ)/u.test(compact)) return false;

  // Requests with no edit verb at the start.
  // "ขอเป็นสไตล์การ์ตูน", "ขอเป็นกลางคืน"
  if (/^(?:ช่วย)?ขอเป็น/u.test(compact)) return true;
  // "พื้นหลังเป็นทะเลหน่อย", "ฉากหลังสีฟ้า"
  if (/^(?:ช่วย|ขอ|อยากได้|อยากให้)?(?:พื้นหลัง|ฉากหลัง|แบคกราวด์|แบ็กกราวด์|background)(?:ในรูป|ในภาพ)?(?:เป็น|เปลี่ยน|สี)/iu.test(compact)) return true;
  // "ให้ผู้ชายใส่หมวก", "ให้ท้องฟ้าเป็นสีชมพู"
  if (/^(?:ช่วย)?(?:ขอ)?ให้(?!ดู|บอก|รู้|อ่าน|เช็ค|เช็ก|ทาย)/u.test(compact) && /(?:ใส่|เป็น|ถือ|เปลี่ยน|เพิ่ม|ถอด|มี)/u.test(compact)) return true;
  // Short colour requests such as "ขอสีฟ้า".
  if (/^ขอ(?:เป็น)?(?:สี|พื้นหลัง|ฉากหลัง|ภาพ|รูป)/u.test(compact)) return true;
  // Polite words may come before the verb, and the subject may come first:
  // "ช่วยในรูปเปลี่ยน...", "ผู้ชายในรูปเปลี่ยนเป็น...", "คนทางขวาใส่หมวก".
  const polite = "(?:ช่วย|ขอให้|ขอ|ลอง|อยากให้|อยากได้|ทำให้|ทำ)?(?:ในรูป|ในภาพ|รูปนี้|ภาพนี้)?(?:ช่วย)?(?:\\S{0,24}?(?:ในรูป|ในภาพ|รูปนี้|ภาพนี้|ทางซ้าย|ทางขวา|ด้านซ้าย|ด้านขวา|ข้างหลัง|ข้างหน้า))?";
  const verbs = "(?:เพิ่ม|ใส่|เปลียน|เปลื่ยน|เติม|ลบ|เอา|ตัด|เปลี่ยน|ปรับ|แต่ง|แก้|ทำ|แปลง|ทำให้|ระบาย|ทา|ย้อม|เบลอ|ครอป|ครอบ|หมุน|พลิก|กลับด้าน|ซูม|ขยาย|ย่อ|เขียน|แปะ|วาง|ติด|ถอด|ล้าง|รีทัช|remove|add|change|replace|make)";
  if (!new RegExp("^" + polite + verbs, "iu").test(compact)) return false;
  // Conversational phrases that start with an edit verb but are not picture edits.
  if (/^(?:เปลี่ยนใจ|เปลี่ยนเรื่อง|เปลี่ยนหัวข้อ|เพิ่มเพื่อน|เพิ่มเงิน|ปรับความเข้าใจ|ตัดปัญหา|ขอโทษ)/u.test(compact)) return false;
  // "ลบรูปนี้" / "เอารูปนี้ออก" is about the photo itself (discard), not editing its content.
  if (/^(?:ช่วย)?(?:ลบ|เอา)(?:รูป|ภาพ)(?:นี้|นั้น)?(?:ออก)?(?:ให้หน่อย|หน่อย|ที|ทีครับ|นะ)?$/u.test(compact)) return false;
  // "เอา" alone is ambiguous ("เอารูปนี้..."); require a removal/addition cue.
  if (/^(?:ช่วย|ขอ)?เอา/u.test(compact) && !/(ออก|เพิ่ม|ใส่|เปลี่ยน)/u.test(compact)) return false;
  // "ทำ" must be "ทำให้..." (make it ...).
  if (/^(?:ช่วย|ขอ)?ทำ(?!ให้|เป็น)/u.test(compact)) return false;
  return true;
}

export function imageAnalyzeInstruction(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const key = softenImageText(raw);
  if (!key || BARE_ANALYZE.has(key) || SAVE.has(key) || DISMISS.has(key) || REMIND.has(key)) return undefined;
  return raw.trim().slice(0, 500);
}

function imageChoices(messageId: string, _saveOnly = false) {
  return [
    { label: "เก็บรูปนี้เข้าคลัง", data: imagePostbackData("img_save", messageId), displayText: "เก็บรูปนี้เข้าคลัง" },
    { label: "วิเคราะห์รูป", data: imagePostbackData("img_analyze", messageId), displayText: "วิเคราะห์รูป" },
  ];
}

function receivedImageText(tone: TalkTone, nickname?: string | null): string {
  const who = nickname?.trim() ? `${nickname.trim()} ` : "";
  return voiced(
    tone,
    `ได้รับรูปแล้วครับ ${who}ส่งรูปเพิ่มได้เลย หรือพิมพ์ “เก็บรูปทั้งหมดเข้าคลัง” เมื่อส่งครบแล้วครับ ถ้าอยากให้แก้รูป พิมพ์บอกได้เลย เช่น “เพิ่มบ้านเข้าไปสามหลัง” หรือ “ใส่หมวกแดงให้หน่อย” (ภายใน 10 นาที)`,
    `ได้รับรูปแล้วครับ ${who}ส่งเพิ่มได้เลย ถ้าครบแล้วพิมพ์ “เก็บรูปทั้งหมดเข้าคลัง” นะครับ อยากให้แก้รูปก็พิมพ์บอกได้ เช่น “เปลี่ยนพื้นหลังเป็นทะเล” ภายใน 10 นาที`,
    `ได้รับรูปแล้วเว้ย ${who}ส่งเพิ่มได้เลย ครบแล้วพิมพ์ “เก็บรูปทั้งหมดเข้าคลัง” อยากให้แก้รูปก็พิมพ์มา เช่น “เพิ่มบ้านเข้าไปสามหลัง” ภายใน 10 นาที`,
  );
}

function missingText(tone: TalkTone): string {
  return voiced(tone, "ไม่เจอรูปนี้แล้วครับ ลองส่งใหม่อีกครั้งนะครับ", "ไม่เจอรูปนี้แล้วนะ ลองส่งใหม่ได้เลย", "ไม่เจอรูปนี้แล้วเว้ย ลองส่งใหม่ดิ");
}

function expiredText(tone: TalkTone): string {
  return voiced(
    tone,
    "โหลดรูปนี้ไม่ได้อีกแล้วครับ อาจหมดอายุแล้ว ลองส่งใหม่อีกครั้งนะครับ",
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
  const messageId = safeMessageId(input.messageId) ?? `staged-${deps.now().getTime()}`;
  const contentType = (input.contentType || "image/jpeg").split(";")[0]?.trim() || "image/jpeg";
  const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : contentType === "image/gif" ? "gif" : "jpg";
  const filename = `image-${messageId}.${extension}`;
  const stored = await deps.files.save({ userId, filename, bytes: input.bytes, contentType });
  if (!stored.stored || !stored.pathname) {
    if (stored.reason === "storage_full") {
      return [textMessage(voiced(
        user.tone,
        "พื้นที่จัดเก็บเต็มแล้วครับ (9.5 GB) ไม่สามารถรับรูปเพิ่มได้ กรุณาลบไฟล์เก่าก่อนแล้วลองใหม่ครับ",
        "พื้นที่จัดเก็บเต็มแล้วครับ (9.5 GB) ลบไฟล์เก่าก่อนแล้วค่อยส่งรูปใหม่นะครับ",
        "พื้นที่เต็ม 9.5 GB แล้วเว้ย ต้องลบไฟล์เก่าก่อนถึงจะส่งรูปเพิ่มได้",
      ))];
    }
    if (stored.reason === "storage_check_failed") {
      return [textMessage(voiced(
        user.tone,
        "ตอนนี้ตรวจสอบพื้นที่จัดเก็บไม่ได้ครับ เพื่อป้องกันค่าใช้จ่าย ระบบจึงระงับการอัปโหลดชั่วคราว ลองใหม่ภายหลังครับ",
        "ตอนนี้เช็กพื้นที่จัดเก็บไม่ได้ครับ เลยพักการอัปโหลดไว้ก่อนเพื่อป้องกันค่าใช้จ่าย ลองใหม่ภายหลังนะครับ",
        "ตอนนี้เช็กพื้นที่ไม่ได้ว่ะ กูเลยปิดอัปโหลดไว้ก่อน กันมึงโดนเก็บตัง ลองใหม่ทีหลัง",
      ))];
    }
    console.error("image staging upload failed: Cloudflare R2 storage is unavailable");
    return [textMessage(voiced(
      user.tone,
      "รับรูปไว้ชั่วคราวไม่สำเร็จครับ ระบบ Cloudflare R2 ยังไม่พร้อม รูปยังไม่ได้ถูกเก็บเข้าคลังหรือวิเคราะห์ ลองส่งใหม่ภายหลังครับ",
      "รับรูปไว้ชั่วคราวไม่สำเร็จครับ ระบบ R2 ยังไม่พร้อม ลองส่งใหม่ภายหลังนะครับ",
      "รับรูปไว้ชั่วคราวไม่ได้ว่ะ ระบบ R2 ยังไม่พร้อม ลองส่งใหม่ทีหลัง",
    ))];
  }
  const latest = await deps.repo.getPendingImage(userId);
  const now = deps.now();
  const createdAt = latest && latest.createdAt.getTime() >= now.getTime()
    ? new Date(latest.createdAt.getTime() + 1)
    : now;
  await deps.repo.upsertPendingImage({
    lineUserId: userId,
    lineMessageId: messageId,
    contentType,
    blobUrl: stored.url,
    blobPathname: stored.pathname,
    createdAt,
  });
  return [textWithPostbacks(receivedImageText(user.tone, user.nickname), imageChoices(messageId))];
}

async function loadStagedBytes(
  deps: BotDeps,
  pending: PendingImageRecord,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (pending.blobUrl) {
    try {
      const response = await fetch(pending.blobUrl);
      if (response.ok) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > 0) {
          return { bytes, contentType: pending.contentType || response.headers.get("content-type") || "image/jpeg" };
        }
      }
    } catch (error) {
      console.error("pending image blob fetch failed", error instanceof Error ? error.message : error);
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
  const current = await deps.repo.getPendingImageByMessage(userId, messageId);
  if (!current) {
    return { pending: null, tone: user.tone, missing: [textMessage(missingText(user.tone))] };
  }
  if (deps.now().getTime() - current.createdAt.getTime() > IMAGE_FOLLOWUP_MS) {
    await deps.repo.clearPendingImage(userId, messageId);
    if (current.blobPathname) await deps.files.remove?.(current.blobPathname);
    return { pending: null, tone: user.tone, missing: [textMessage(expiredText(user.tone))] };
  }
  return { pending: current, tone: user.tone, missing: [] };
}

export async function runImageAction(input: {
  userId: string;
  deps: BotDeps;
  action: ImageAction;
  messageId?: string;
  instruction?: string;
  /** Extra text sent before the result, e.g. which of several photos was edited. */
  note?: string;
  /** Quoted library image: do not clear or delete any staged photo. */
  keepSource?: boolean;
  /** Source bytes already loaded (quoted library image). */
  source?: { bytes: Uint8Array; contentType: string };
  buildLineImage?: LineImageReplyBuilder;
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

  const resolved = input.keepSource && input.source && input.action === "img_edit"
    ? {
        pending: {
          lineUserId: input.userId,
          lineMessageId: messageId,
          contentType: input.source.contentType,
          blobUrl: null,
          blobPathname: null,
          createdAt: input.deps.now(),
        } as PendingImageRecord,
        tone: (await loadUser(input.deps, input.userId)).tone,
        missing: [] as LineMessage[],
      }
    : await resolvePending(input.deps, input.userId, messageId);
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
    await input.deps.repo.clearPendingImage(input.userId, messageId);
    if (pending.blobPathname) await input.deps.files.remove?.(pending.blobPathname);
    return [textMessage(voiced(tone, "ยกเลิกแล้วครับ รูปนี้ยังไม่ได้ถูกเก็บเข้าคลัง", "ยกเลิกแล้วครับ รูปนี้ยังไม่ได้ถูกเก็บเข้าคลัง", "โอเค ยกเลิกแล้ว รูปยังไม่เข้าคลังเว้ย"))];
  }

  const loaded = input.source ?? (await loadStagedBytes(input.deps, pending));
  if (!loaded) return [textMessage(expiredText(tone))];

  if (input.action === "img_analyze") {
    if (!input.deps.ai.enabled) {
      return [
        textWithPostbacks(
          voiced(
            tone,
            "ยังอ่านรูปนี้ไม่ได้ครับ เพราะยังไม่ได้ตั้งค่า AI",
            "ยังอ่านรูปนี้ไม่ได้นะ เพราะยังไม่ได้ตั้งค่า AI",
            "กูยังอ่านรูปนี้ไม่ได้เว้ย เพราะยังไม่ได้ตั้ง AI",
          ),
          imageChoices(messageId),
        ),
      ];
    }
    const summary = await describeFor(
      input.deps,
      loaded,
      analyzePrompt(input.instruction, tone),
      tone,
      "analyze",
      shouldSearchImageFacts(input.instruction),
    );
    if (!summary) {
      return [
        textWithPostbacks(
          voiced(tone, "อ่านรูปไม่สำเร็จครับ ลองใหม่อีกครั้งนะครับ", "อ่านรูปไม่สำเร็จนะ ลองใหม่อีกที", "กูอ่านรูปไม่สำเร็จเว้ย ลองใหม่อีกทีดิ"),
          imageChoices(messageId),
        ),
      ];
    }
    await input.deps.repo.clearPendingImage(input.userId, messageId);
    if (pending.blobPathname) await input.deps.files.remove?.(pending.blobPathname);
    const lead = voiced(tone, "วิเคราะห์รูปให้แล้วครับ", "วิเคราะห์รูปให้แล้วครับ", "วิเคราะห์ให้แล้วเว้ย");
    return [textMessage(`${lead}\n${enforceMaleVoice(summary, tone)}`)];
  }

  if (input.action === "img_edit") {
    if (!isImageWorkerConfigured(input.deps.config)) {
      return [textMessage("ตอนนี้ยังไม่ได้เปิดใช้งานระบบแก้รูปครับ")];
    }
    const instruction = input.instruction?.trim() ?? "";
    if (!instruction) return [textMessage("บอกหน่อยว่าอยากแก้รูปตรงไหน เช่น เปลี่ยนพื้นหลังเป็นทะเล")];
    try {
      const stored = await generateAndStoreImageDetailed(
        input.deps.config,
        input.deps.files,
        input.deps.repo,
        {
          userId: input.userId,
          prompt: instruction,
          image: { bytes: loaded.bytes, mimeType: loaded.contentType },
        },
        { now: input.deps.now },
      );
      // Release only this staged copy of the source. A copy the user saved to the library is left alone.
      if (!input.keepSource) {
        await input.deps.repo.clearPendingImage(input.userId, messageId);
        if (pending.blobPathname && !(await isSavedLibraryBlob(input.deps, input.userId, messageId, pending.blobPathname))) {
          await input.deps.files.remove?.(pending.blobPathname);
        }
      }
      // Remember the result so the next edit instruction can edit the edited image again.
      await stageGeneratedImage(input.userId, stored, input.deps);
      const prefix = input.note ? [textMessage(input.note)] : [];
      return [...prefix, textMessage("แก้รูปให้แล้วครับ"), ...(await lineImageOrLink(input, stored, {
        altText: "ภาพที่แก้ไขด้วย TuiDui AI",
        title: "ภาพที่แก้ไขแล้ว",
        body: instruction,
      }))];
    } catch (error) {
      console.error("image edit failed", error instanceof Error ? error.message : "unknown");
      if (error instanceof ImageGenerationError || error instanceof ImagePreparationError) {
        return [textMessage(error.userMessage)];
      }
      return [textMessage("แก้รูปไม่สำเร็จครับ ลองใหม่อีกครั้งภายหลังได้ครับ")];
    }
  }

  if (input.action === "img_remind") {
    return remindFromImage(input.deps, input.userId, pending.lineMessageId, loaded, tone);
  }

  return saveImage(input.deps, input.userId, pending, loaded, tone);
}

function alreadySavedText(tone: TalkTone): string {
  return voiced(
    tone,
    "เก็บรูปนี้ไว้ในคลังแล้วครับ ไม่ได้บันทึกซ้ำ",
    "เก็บรูปนี้ไว้ในคลังแล้วนะ ไม่ได้บันทึกซ้ำ",
    "รูปนี้เข้าคลังไปแล้วเว้ย ไม่ได้บันทึกซ้ำ",
  );
}

function analyzePrompt(instruction: string | undefined, tone: TalkTone): string {
  const style = tone === "bestie"
    ? "ใช้สไตล์เพื่อนสนิทมึง-กูให้สม่ำเสมอ"
    : tone === "close"
      ? "ใช้สไตล์เพื่อนสนิท อบอุ่น เป็นธรรมชาติ ไม่เป็นทางการเกินไป"
      : "ใช้สไตล์สุภาพเป็นกันเอง ลงท้ายครับ/นะครับอย่างเป็นธรรมชาติ";
  const extra = imageAnalyzeInstruction(instruction);
  return `${IMAGE_ANALYZE_PROMPT}\nกฎความถูกต้อง: ห้ามเดาประเทศ เมือง สถานที่ หรือสาขาจากโลโก้ แบรนด์ สถาปัตยกรรม หรือบรรยากาศเพียงอย่างเดียว ต้องแยกสิ่งที่เห็นจริงออกจากข้อสันนิษฐาน หากไม่มีหลักฐานเพียงพอให้บอกว่ายังระบุไม่ได้อย่างแน่ชัด\nสไตล์คำตอบ: ${style}${extra ? `\nคำถามจากผู้ใช้: ${extra}\nตอบคำถามนี้จากภาพโดยตรง` : ""}\nถ้าข้อความของผู้ใช้ดูเหมือนขอให้แก้ไขหรือแต่งภาพ ห้ามบอกว่าแก้รูปไม่ได้หรือบอกว่าตัวเองเป็นแค่ AI วิเคราะห์ภาพ ให้ตอบสั้น ๆ ว่าถ้าต้องการแก้รูป ให้ส่งรูปแล้วพิมพ์สิ่งที่อยากเปลี่ยนได้เลย เช่น "เพิ่มบ้านเข้าไปสามหลัง" หรือ "เปลี่ยนพื้นหลังเป็นทะเล" หรือให้ตอบกลับ (reply) รูปนั้นแล้วพิมพ์คำสั่ง จากนั้นค่อยตอบคำถามถ้ามี`;
}

async function describeFor(
  deps: BotDeps,
  loaded: { bytes: Uint8Array; contentType: string },
  prompt: string,
  tone: TalkTone,
  kind: "analyze" | "save" | "remind",
  webSearch = false,
): Promise<string | null> {
  if (!deps.ai.enabled) {
    if (kind === "save") {
      return voiced(
        tone,
        "เก็บรูปไว้แล้วครับ ยังอ่านเนื้อหาไม่ได้เพราะยังไม่ได้ตั้งค่า AI",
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
        "เก็บรูปไว้แล้วครับ ไฟล์ใหญ่ไปหน่อยเลยยังไม่สรุปเนื้อหา",
        "เก็บรูปไว้แล้วนะ ไฟล์ใหญ่ไปหน่อยเลยยังไม่สรุปเนื้อหา",
        "เก็บรูปไว้แล้วนะเว้ย แต่ไฟล์ใหญ่ไป ยังไม่สรุปเนื้อหา",
      );
    }
    return null;
  }
  try {
    return await deps.ai.describeImage({ mimeType: loaded.contentType || "image/jpeg", bytes: loaded.bytes, prompt, webSearch });
  } catch (error) {
    console.error("image describe failed", error instanceof Error ? error.message : error);
    if (webSearch) {
      return voiced(
        tone,
        "ตอนนี้ค้นเว็บเพื่อตรวจสอบข้อมูลจากภาพไม่ได้ครับ จึงยังยืนยันสถานที่หรือแบรนด์ไม่ได้ และจะไม่ฟันธงจากโลโก้หรือบรรยากาศเพียงอย่างเดียว",
        "ตอนนี้ค้นเว็บยืนยันข้อมูลจากภาพไม่ได้ครับ เลยยังบอกสถานที่หรือแบรนด์แบบชัวร์ ๆ ไม่ได้ ไม่ขอเดาจากโลโก้หรือบรรยากาศนะครับ",
        "ตอนนี้ค้นเว็บเช็กให้ไม่ได้ว่ะ กูเลยยังฟันธงสถานที่หรือแบรนด์ไม่ได้ ไม่เดาจากโลโก้หรือบรรยากาศให้มึงมั่ว ๆ แน่นอน",
      );
    }
    if (kind === "save") {
      return voiced(tone, "เก็บรูปไว้แล้วครับ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะ แต่สรุปไม่สำเร็จ", "เก็บรูปไว้แล้วนะเว้ย แต่สรุปไม่สำเร็จ");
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
  const filename = `image-${pending.lineMessageId}.jpg`;
  const { created } = await deps.repo.addImageAsset({
    lineUserId: userId,
    kind: "image",
    title: "รูปภาพจาก LINE",
    filename,
    mimeType: loaded.contentType,
    summary: "รูปภาพจาก LINE",
    blobUrl: pending.blobUrl,
    blobPathname: pending.blobPathname,
    lineMessageId: pending.lineMessageId,
  });
  const persisted = await deps.repo.findImageAssetByMessage(userId, pending.lineMessageId);
  if (!persisted || persisted.kind !== "image" || persisted.lineUserId !== userId) {
    return [textMessage("บันทึกรูปไม่สำเร็จครับ ยังตรวจไม่พบรูปในคลัง จึงยังไม่ได้ยืนยันการบันทึก ลองใหม่อีกครั้งได้เลย")];
  }
  await deps.repo.clearPendingImage(userId, pending.lineMessageId);
  if (!created) return [textMessage(alreadySavedText(tone))];
  const lead = voiced(tone, "เก็บรูปเข้าคลังเรียบร้อยครับ เปิดดูได้จากเมนูคลัง", "เก็บรูปเข้าคลังเรียบร้อยครับ เปิดดูได้จากเมนูคลัง", "เก็บรูปเข้าคลังเรียบร้อยแล้วเว้ย เปิดดูในคลังได้เลย");
  return [textMessage(lead)];
}

async function remindFromImage(
  deps: BotDeps,
  userId: string,
  messageId: string,
  loaded: { bytes: Uint8Array; contentType: string },
  tone: TalkTone,
): Promise<LineMessage[]> {
  const follow = imageChoices(messageId);
  if (!deps.ai.enabled || loaded.bytes.byteLength > MAX_IMAGE_BYTES) {
    return [
      textWithPostbacks(
        voiced(
          tone,
          "ยังอ่านวันนัดจากรูปนี้ไม่ได้ครับ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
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
        voiced(tone, "อ่านรูปเพื่อตั้งเตือนไม่สำเร็จครับ ลองใหม่อีกครั้งนะครับ", "อ่านรูปเพื่อตั้งเตือนไม่สำเร็จนะ ลองใหม่ได้เลย", "กูอ่านรูปเพื่อตั้งเตือนไม่สำเร็จเว้ย ลองใหม่ดิ"),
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
    const lead = voiced(tone, "ตั้งเตือนจากรูปให้แล้วครับ", "ตั้งเตือนจากรูปให้แล้วนะ", "จัดไป ตั้งเตือนจากรูปให้แล้วเว้ย");
    return [textWithPostbacks(`${lead}\n${reminder.text}\n${describeReminder(reminder)}`, follow)];
  }
  if (parsed.kind === "needs_time") {
    const task = parsed.text || "เรื่องในรูป";
    return [
      textWithPostbacks(
        voiced(
          tone,
          `ในรูปเจอเรื่อง "${task}" แต่ยังไม่มีเวลาชัดครับ พิมพ์ใหม่แบบสั้นได้เลย เช่น เตือน ${task} พรุ่งนี้เช้า`,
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
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดครับ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดนะ ถ้าจะให้เตือน พิมพ์เรื่องกับเวลาได้เลย เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
        "ในรูปยังไม่เห็นวันนัดหรือวันครบกำหนดเว้ย อยากให้เตือนพิมพ์เรื่องกับเวลามา เช่น เตือนจ่ายค่าไฟ พรุ่งนี้เช้า",
      ),
      follow,
    ),
  ];
}


async function lineImageOrLink(
  input: { userId: string; deps: BotDeps; buildLineImage?: LineImageReplyBuilder },
  stored: StoredGeneratedImage,
  card: { altText: string; title: string; body: string },
): Promise<LineMessage[]> {
  const build = input.buildLineImage ?? buildLineImageUrls;
  let urls: { originalContentUrl: string; previewImageUrl: string } | null = null;
  try {
    urls = await build(input.deps.files, input.userId, stored);
  } catch (error) {
    console.error("LINE image message preparation failed", error instanceof Error ? error.message : "unknown");
  }
  if (urls) return [imageMessage(urls)];
  return [linkCard({ altText: card.altText, title: card.title, body: card.body.slice(0, 240), label: "เปิดรูป", url: stored.url })];
}

async function isSavedLibraryBlob(deps: BotDeps, userId: string, messageId: string, pathname: string): Promise<boolean> {
  try {
    const asset = await deps.repo.findImageAssetByMessage(userId, messageId);
    return Boolean(asset && asset.blobPathname === pathname);
  } catch {
    return true;
  }
}

/**
 * Remembers a generated or edited image as this user's newest pending image, so the next edit
 * instruction (within IMAGE_FOLLOWUP_MS) applies to it. Best effort: failures never block the reply.
 */
export async function stageGeneratedImage(userId: string, stored: StoredGeneratedImage, deps: BotDeps): Promise<void> {
  if (!stored.pathname) return;
  try {
    const latest = await deps.repo.getPendingImage(userId);
    const now = deps.now();
    const createdAt = latest && latest.createdAt.getTime() >= now.getTime()
      ? new Date(latest.createdAt.getTime() + 1)
      : now;
    const id = "gen-" + now.getTime().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    await deps.repo.upsertPendingImage({
      lineUserId: userId,
      lineMessageId: id,
      contentType: stored.mimeType,
      blobUrl: stored.url,
      blobPathname: stored.pathname,
      createdAt,
    });
  } catch (error) {
    console.error("staging generated image failed", error instanceof Error ? error.message : "unknown");
  }
}

async function fetchSignedBytes(url: string | null): Promise<Uint8Array | null> {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > 0 ? bytes : null;
  } catch (error) {
    console.error("quoted image fetch failed", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

/**
 * Edit requested by replying to (quoting) an earlier message. The quoted id is looked up only among
 * this user's staged photos and this user's saved library images, so another user's image is never used.
 * Returns null when the text is not an edit request, so quoted replies keep their normal behaviour.
 */
export async function consumeQuotedImageEdit(
  userId: string,
  text: string,
  quotedMessageId: string,
  deps: BotDeps,
): Promise<LineMessage[] | null> {
  if (!isImageWorkerConfigured(deps.config)) return null;
  const quoted = safeMessageId(quotedMessageId);
  if (!quoted) return null;
  const explicitEdit = classifyImageFollowUp(text, { allowEdit: true }) === "edit";
  const naturalEdit =
    !explicitEdit &&
    detectIntent(text, deps.now()).type === "chat" &&
    isNaturalImageEditInstruction(text);
  if (!explicitEdit && !naturalEdit) return null;
  const staged = await deps.repo.getPendingImageByMessage(userId, quoted);
  if (staged) {
    return runImageAction({ userId, deps, action: "img_edit", messageId: quoted, instruction: text });
  }
  const asset = await deps.repo.findImageAssetByMessage(userId, quoted);
  if (asset && asset.lineUserId === userId && asset.kind === "image") {
    const user = await loadUser(deps, userId);
    const bytes = await fetchSignedBytes(asset.blobUrl);
    if (!bytes) return [textMessage(expiredText(user.tone))];
    return runImageAction({
      userId,
      deps,
      action: "img_edit",
      messageId: quoted,
      instruction: text,
      keepSource: true,
      source: { bytes, contentType: asset.mimeType || "image/jpeg" },
    });
  }
  if (naturalEdit) return null;
  const user = await loadUser(deps, userId);
  return [textMessage(voiced(
    user.tone,
    "แก้รูปที่ตอบกลับนี้ไม่ได้ครับ ตอบกลับได้เฉพาะรูปที่คุณส่งมาเอง หรือส่งรูปใหม่แล้วพิมพ์บอกว่าอยากแก้แบบไหนได้เลยครับ",
    "แก้รูปที่ตอบกลับนี้ไม่ได้นะ ตอบกลับได้เฉพาะรูปที่ส่งมาเอง หรือส่งรูปใหม่แล้วบอกได้เลยว่าจะให้แก้แบบไหน",
    "แก้รูปที่ตอบกลับนี้ไม่ได้เว้ย ตอบกลับได้เฉพาะรูปที่มึงส่งมาเอง หรือส่งรูปใหม่แล้วบอกมาว่าจะให้แก้แบบไหน",
  ))];
}

/** Natural reply while a recent image is waiting. Null lets the normal command/chat path run. */
export async function consumePendingImageText(userId: string, text: string, deps: BotDeps): Promise<LineMessage[] | null> {
  const now = deps.now();
  const follow = classifyImageFollowUp(text, { allowEdit: isImageWorkerConfigured(deps.config) });
  const staged = await deps.repo.listPendingImages(userId, 20);
  const active: PendingImageRecord[] = [];
  for (const image of staged) {
    if (now.getTime() - image.createdAt.getTime() > IMAGE_FOLLOWUP_MS) {
      await deps.repo.clearPendingImage(userId, image.lineMessageId);
      if (image.blobPathname) await deps.files.remove?.(image.blobPathname);
    } else {
      active.push(image);
    }
  }

  if (follow === "save" && active.length === 0) {
    const user = await loadUser(deps, userId);
    return [textMessage(voiced(
      user.tone,
      "ตอนนี้ไม่มีรูปที่รอเก็บเข้าคลังครับ ยังไม่มีการบันทึกรูปเพิ่ม ส่งรูปมาใหม่ได้เลยนะครับ",
      "ตอนนี้ไม่มีรูปที่รอเก็บเข้าคลังครับ ยังไม่ได้บันทึกรูปเพิ่ม ส่งมาใหม่ได้เลย",
      "ตอนนี้ไม่มีรูปที่รอเก็บเข้าคลังเว้ย ยังไม่ได้บันทึกอะไรเพิ่ม ส่งมาใหม่ดิ",
    ))];
  }

  // "analyze" here can come only from the broad rule that any mention of the photo ("ในรูป", "รูปนี้"...)
  // is a question about it, or from a place/brand lookup. An edit request wins over both.
  const naturalEdit =
    (!follow || follow === "analyze") &&
    active.length > 0 &&
    isImageWorkerConfigured(deps.config) &&
    detectIntent(text, now).type === "chat" &&
    isNaturalImageEditInstruction(text);
  if (naturalEdit) {
    const pending = active[0]!;
    const note = active.length > 1 ? "มีรูปที่ส่งมา " + active.length + " รูป ผมแก้รูปล่าสุดให้นะครับ" : undefined;
    return runImageAction({ userId, deps, action: "img_edit", messageId: pending.lineMessageId, instruction: text, note });
  }

  if (follow) {
    const action: ImageAction =
      follow === "save" ? "img_save" : follow === "analyze" ? "img_analyze" : follow === "remind" ? "img_remind" : follow === "edit" ? "img_edit" : "img_dismiss";
    if (follow === "save" && active.length > 0) {
      const requestedCount = requestedImageCount(text, active.length);
      const selected = active.slice(0, requestedCount);
      let savedCount = 0;
      const failures: string[] = [];
      for (const image of selected) {
        const result = await runImageAction({
          userId,
          deps,
          action,
          messageId: image.lineMessageId,
          instruction: text,
        });
        const persisted = await deps.repo.findImageAssetByMessage(userId, image.lineMessageId);
        if (persisted?.kind === "image" && persisted.lineUserId === userId) {
          savedCount += 1;
        } else {
          const reply = result.map((message) => message.type === "text" ? message.text : "").join("\n");
          failures.push(reply || "ตรวจไม่พบรูปในคลังหลังบันทึก");
        }
      }
      if (savedCount === selected.length) {
        const user = await loadUser(deps, userId);
        return [textMessage(voiced(
          user.tone,
          `เก็บรูปเข้าคลังเรียบร้อย ${savedCount} รูปครับ เปิดดูได้จากเมนูคลัง`,
          `เก็บรูปเข้าคลังเรียบร้อย ${savedCount} รูปครับ เปิดดูได้จากเมนูคลัง`,
          `เก็บรูปเข้าคลังเรียบร้อย ${savedCount} รูปแล้วเว้ย เปิดดูในคลังได้เลย`,
        ))];
      }
      return [textMessage(`บันทึกสำเร็จ ${savedCount}/${selected.length} รูปครับ\n${failures.join("\n")}`)];
    }
    const pending = active[0];
    if (!pending) {
      if (follow === "edit") {
        const user = await loadUser(deps, userId);
        return [textMessage(voiced(
          user.tone,
          "ยังไม่มีรูปให้แก้ครับ ส่งรูปมาก่อน แล้วพิมพ์บอกว่าอยากแก้แบบไหน เช่น “แก้รูปนี้ ใส่หมวกแดงให้หน่อย” ภายใน 10 นาที หรือจะตอบกลับ (reply) รูปที่เคยส่งมาก็ได้ครับ",
          "ยังไม่มีรูปให้แก้นะ ส่งรูปมาก่อน แล้วบอกได้เลยว่าอยากแก้แบบไหน ภายใน 10 นาที",
          "ยังไม่มีรูปให้แก้เว้ย ส่งรูปมาก่อน แล้วบอกมาว่าจะให้แก้แบบไหน ภายใน 10 นาที",
        ))];
      }
      return null;
    }
    const note = follow === "edit" && active.length > 1
      ? "มีรูปที่ส่งมา " + active.length + " รูป ผมแก้รูปล่าสุดให้นะครับ"
      : undefined;
    return runImageAction({ userId, deps, action, messageId: pending.lineMessageId, instruction: text, note });
  }
  return null;
}

function requestedImageCount(raw: string, available: number): number {
  const normalized = raw.replace(/[๐-๙]/g, (digit) => String("๐๑๒๓๔๕๖๗๘๙".indexOf(digit)));
  if (/ทั้งหมด|ทุกรูป|ทุกภาพ|รูปที่ส่งมา|รูปเมื่อกี้ทั้งหมด/u.test(normalized)) return available;
  const numeric = normalized.match(/(\d+)\s*รูป/u) ?? normalized.match(/รูป\s*(\d+)/u);
  if (numeric) return Math.max(1, Math.min(available, Number(numeric[1]) || 1));
  const thai = normalized.match(/(หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า)\s*รูป/u);
  const thaiCounts: Record<string, number> = { หนึ่ง: 1, สอง: 2, สาม: 3, สี่: 4, ห้า: 5, หก: 6, เจ็ด: 7, แปด: 8, เก้า: 9 };
  if (thai) return Math.max(1, Math.min(available, thaiCounts[thai[1]] ?? 1));
  // A general save command applies to the whole staged batch. Only phrases
  // explicitly referring to one image should save the newest image alone.
  if (/(?:รูปนี้|ภาพนี้|รูปล่าสุด|ภาพล่าสุด|รูปเดียว|ภาพเดียว)/u.test(normalized)) return 1;
  return available;
}

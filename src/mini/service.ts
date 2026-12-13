import { signMagicToken, verifyMagicToken } from "@/src/auth/magic";
import { verifyLineIdToken } from "@/src/auth/liff";
import { liffChannelId, magicLinkSecret, type AppConfig } from "@/src/config";
import type { Repository } from "@/src/db/repository";
import { parseTalkTone, type AiMode, type AssetKind, type TalkTone, type UserRecord } from "@/src/db/types";
import { markDone, snoozeReminder } from "@/src/reminders/engine";
import { describeReminder } from "@/src/reminders/format";
import { reminderOccursOn } from "@/src/reminders/match";
import { nextRegularAfter } from "@/src/reminders/schedule";
import { bkkDateTime, formatBkk, formatBkkDateKey, parseHm } from "@/src/time/bangkok";

export interface MiniUser {
  nickname: string | null;
  displayName: string | null;
  tone: TalkTone;
  aiMode: AiMode;
  webSearchEnabled: boolean;
  morningSummaryTime: string;
  morningSummaryEnabled: boolean;
}

export interface MiniReminder {
  id: string;
  text: string;
  when: string;
  urgent: boolean;
  recurring: boolean;
}

export interface MiniAsset {
  id: string;
  kind: AssetKind;
  title: string;
  summary: string | null;
  blobUrl: string | null;
  mimeType: string | null;
  createdAt: string;
  when: string;
}

export interface MiniMemory {
  id: string;
  content: string;
  createdAt: string;
  when: string;
}

export function toMiniUser(user: UserRecord): MiniUser {
  return {
    nickname: user.nickname,
    displayName: user.displayName,
    tone: user.tone,
    aiMode: user.aiMode,
    webSearchEnabled: user.webSearchEnabled,
    morningSummaryTime: user.morningSummaryTime,
    morningSummaryEnabled: user.morningSummaryEnabled,
  };
}

export function userIdFromRequest(request: Request, config: AppConfig, now: Date): string | null {
  const header = request.headers.get("authorization") ?? "";
  const bearer = /^bearer\s+(\S+)/i.exec(header)?.[1];
  const query = new URL(request.url).searchParams.get("t");
  const token = bearer || query;
  if (!token) return null;
  return verifyMagicToken(token, magicLinkSecret(config), now.getTime())?.uid ?? null;
}

export async function openSession(input: {
  repo: Repository;
  config: AppConfig;
  now: Date;
  token?: string;
  idToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ token: string; user: MiniUser } | { error: string; status: number }> {
  const secret = magicLinkSecret(input.config);
  if (!secret) return { error: "ยังไม่ได้ตั้งรหัสสำหรับลิงก์เข้าแอป", status: 500 };

  if (input.token) {
    const verified = verifyMagicToken(input.token, secret, input.now.getTime());
    if (!verified) return { error: "ลิงก์หมดอายุหรือไม่ถูกต้อง", status: 401 };
    const user = await input.repo.ensureUser(verified.uid, { morningSummaryTime: input.config.morningSummaryDefault });
    return { token: input.token, user: toMiniUser(user) };
  }

  if (input.idToken) {
    const clientId = liffChannelId(input.config);
    if (!clientId) return { error: "ยังไม่ได้ตั้งค่า LIFF", status: 400 };
    const lineUser = await verifyLineIdToken(input.idToken, clientId, input.fetchImpl);
    if (!lineUser) return { error: "ยืนยันตัวตนกับ LINE ไม่สำเร็จ", status: 401 };
    let user = await input.repo.ensureUser(lineUser.userId, { morningSummaryTime: input.config.morningSummaryDefault });
    if (lineUser.name && !user.displayName) {
      user = await input.repo.updateProfile(user.lineUserId, { displayName: lineUser.name });
    }
    const token = signMagicToken(user.lineUserId, secret, input.now.getTime());
    return { token, user: toMiniUser(user) };
  }

  return { error: "ไม่มีข้อมูลเข้าสู่ระบบ", status: 400 };
}

function assetTitle(asset: { title: string | null; filename: string | null; kind: AssetKind }): string {
  return asset.title || asset.filename || (asset.kind === "image" ? "รูปภาพ" : asset.kind === "file" ? "ไฟล์" : "โน้ต");
}

export async function loadToday(repo: Repository, userId: string, dateKey: string) {
  const [reminders, assets] = await Promise.all([repo.listReminders(userId), repo.listAssets(userId)]);
  const active = reminders.filter((reminder) => reminder.status === "active");
  const matched = active
    .filter((reminder) => reminderOccursOn(reminder, dateKey))
    .sort((a, b) => a.hour - b.hour || a.minute - b.minute);
  const dayAssets = assets
    .filter((asset) => formatBkkDateKey(asset.createdAt) === dateKey)
    .map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      title: assetTitle(asset),
      summary: asset.summary,
      blobUrl: asset.blobUrl,
      mimeType: asset.mimeType,
      createdAt: asset.createdAt.toISOString(),
      when: formatBkk(asset.createdAt),
    }));
  return {
    date: dateKey,
    counts: {
      recurring: active.filter((reminder) => reminder.recurrence).length,
      waiting: active.filter((reminder) => !reminder.recurrence).length,
    },
    reminders: matched.map((reminder) => ({
      id: reminder.id,
      text: reminder.text,
      when: describeReminder(reminder),
      urgent: reminder.urgent,
      recurring: Boolean(reminder.recurrence),
    })),
    assets: dayAssets,
  };
}

export async function loadVault(repo: Repository, userId: string) {
  const [memories, assets] = await Promise.all([repo.listMemories(userId), repo.listAssets(userId)]);
  return {
    memories: memories.map((memory) => ({
      id: memory.id,
      content: memory.content,
      createdAt: memory.createdAt.toISOString(),
      when: formatBkk(memory.createdAt),
    })),
    assets: assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      title: assetTitle(asset),
      summary: asset.summary,
      blobUrl: asset.blobUrl,
      mimeType: asset.mimeType,
      filename: asset.filename,
      createdAt: asset.createdAt.toISOString(),
      when: formatBkk(asset.createdAt),
    })),
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function createAppReminder(
  repo: Repository,
  userId: string,
  input: { text?: string; date?: string; time?: string; repeat?: string; urgent?: boolean },
  now: Date,
) {
  const text = input.text?.trim() ?? "";
  if (text.length < 1 || text.length > 200) return { error: "ใส่ข้อความเตือนสั้นๆ ก่อนนะครับ" };
  if (!input.date || !DATE_RE.test(input.date)) return { error: "เลือกวันที่ให้ครบครับ" };
  const clock = parseHm(input.time ?? "");
  if (!clock) return { error: "เลือกเวลาให้ครบครับ" };
  const repeat = input.repeat ?? "once";
  if (!["once", "daily", "weekly", "monthly"].includes(repeat)) return { error: "รูปแบบเตือนซ้ำไม่ถูกต้อง" };
  const [year, month, day] = input.date.split("-").map(Number);
  const calendar = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  if (
    !year ||
    !month ||
    !day ||
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return { error: "วันที่ไม่ถูกต้อง" };
  }
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const recurrence = repeat === "once" ? null : (repeat as "daily" | "weekly" | "monthly");
  let nextFireAt = bkkDateTime(year, month, day, clock.hour, clock.minute);
  if (recurrence && nextFireAt.getTime() <= now.getTime()) {
    nextFireAt = nextRegularAfter(
      {
        recurrence,
        hour: clock.hour,
        minute: clock.minute,
        weekday: recurrence === "weekly" ? weekday : null,
        dayOfMonth: recurrence === "monthly" ? day : null,
      },
      now,
    );
  } else if (!recurrence && nextFireAt.getTime() <= now.getTime()) {
    return { error: "เวลานี้ผ่านมาแล้วครับ เลือกเวลาถัดไปนะครับ" };
  }
  const reminder = await repo.addReminder({
    lineUserId: userId,
    text,
    nextFireAt,
    recurrence,
    hour: clock.hour,
    minute: clock.minute,
    weekday: recurrence === "weekly" ? weekday : null,
    dayOfMonth: recurrence === "monthly" ? day : null,
    urgent: Boolean(input.urgent),
  });
  return { reminder };
}

export async function actOnReminder(
  repo: Repository,
  userId: string,
  id: string,
  action: string,
  now: Date,
): Promise<{ ok: true } | { error: string }> {
  if (action === "delete") {
    const reminder = await repo.getReminder(id);
    if (!reminder || reminder.lineUserId !== userId) return { error: "ไม่เจอเตือนนี้แล้วครับ" };
    await repo.updateReminder(id, { status: "cancelled", nextFireAt: null, snoozed: false });
    return { ok: true };
  }
  if (action === "done") {
    const result = await markDone(repo, id, userId, now);
    if (!result.ok) return { error: "ปิดเตือนนี้ไม่ได้แล้วครับ" };
    return { ok: true };
  }
  if (action === "snooze") {
    const result = await snoozeReminder(repo, id, userId, now);
    if (!result.ok) return { error: "เลื่อนเตือนนี้ไม่ได้ครับ" };
    return { ok: true };
  }
  return { error: "ไม่รู้จักคำสั่งนี้" };
}

export async function createNote(repo: Repository, userId: string, content: string) {
  const text = content.trim();
  if (text.length < 1 || text.length > 2000) return { error: "เขียนโน้ตสักนิดก่อนนะครับ" };
  const asset = await repo.addAsset({
    lineUserId: userId,
    kind: "note",
    title: text.slice(0, 80),
    summary: text,
    extractedText: text,
  });
  return { id: asset.id };
}

export async function removeVaultItem(repo: Repository, userId: string, id: string, kind: string, files?: { remove?: (pathname: string) => Promise<boolean> }) {
  if (kind === "memory") {
    const ok = await repo.deleteMemory(userId, id);
    return ok ? { ok: true as const } : { error: "ไม่เจอรายการนี้แล้วครับ" };
  }
  const asset = (await repo.listAssets(userId)).find((item) => item.id === id);
  if (!asset) return { error: "ไม่เจอรายการนี้แล้วครับ" };
  // Delete the private R2 object first. Keep the database row if storage deletion fails,
  // so the user can retry and the vault never silently loses track of an orphaned object.
  if (asset.blobPathname) {
    if (!files?.remove) return { error: "ระบบจัดเก็บไฟล์ยังไม่พร้อม รายการยังอยู่ในคลังครับ" };
    // Wait for R2 to confirm deletion before removing the vault record.
    // A failed/throwing storage request must leave the database row intact for retry.
    try {
      const removed = await files.remove(asset.blobPathname);
      if (!removed) return { error: "ลบไฟล์จากคลาวด์ไม่สำเร็จ รายการยังอยู่ในคลัง ลองใหม่อีกครั้งครับ" };
    } catch (error) {
      console.error("Vault R2 deletion failed", error instanceof Error ? error.message : error);
      return { error: "ติดต่อคลาวด์เพื่อลบไฟล์ไม่สำเร็จ รายการยังอยู่ในคลัง ลองใหม่อีกครั้งครับ" };
    }
  }
  const ok = await repo.deleteAsset(userId, id);
  return ok ? { ok: true as const } : { error: "ลบไฟล์ออกจากคลังไม่สำเร็จ ลองรีเฟรชแล้วตรวจสอบอีกครั้งครับ" };
}

export async function saveSettings(
  repo: Repository,
  userId: string,
  input: {
    nickname?: string;
    tone?: string;
    aiMode?: string;
    webSearchEnabled?: boolean;
    morningSummaryEnabled?: boolean;
    morningSummaryTime?: string;
  },
) {
  const patch: {
    nickname?: string | null;
    tone?: TalkTone;
    aiMode?: AiMode;
    webSearchEnabled?: boolean;
  } = {};
  if (input.nickname !== undefined) {
    const nickname = input.nickname.trim().slice(0, 40);
    patch.nickname = nickname || null;
  }
  if (input.tone !== undefined) {
    const tone = parseTalkTone(input.tone);
    if (!tone) return { error: "สไตล์การคุยไม่ถูกต้อง" };
    patch.tone = tone;
  }
  if (input.aiMode !== undefined) {
    if (input.aiMode !== "auto" && input.aiMode !== "fast" && input.aiMode !== "deep") return { error: "โหมด AI ไม่ถูกต้อง" };
    patch.aiMode = input.aiMode;
  }
  if (input.webSearchEnabled !== undefined) patch.webSearchEnabled = Boolean(input.webSearchEnabled);
  if (input.morningSummaryTime !== undefined && !parseHm(input.morningSummaryTime)) {
    return { error: "เวลาสรุปเช้าไม่ถูกต้อง" };
  }
  let user = await repo.updateProfile(userId, patch);
  if (input.morningSummaryEnabled !== undefined || input.morningSummaryTime !== undefined) {
    user = await repo.setMorning(userId, {
      enabled: input.morningSummaryEnabled,
      time: input.morningSummaryTime,
    });
  }
  return { user: toMiniUser(user) };
}

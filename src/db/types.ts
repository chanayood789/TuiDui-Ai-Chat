export type Recurrence = "daily" | "weekly" | "monthly";
export type ReminderStatus = "active" | "done" | "cancelled";
export type ScheduledReminderAction =
  | { type: "youtube_latest"; query: string }
  | { type: "sports_latest_result"; query: string }
  | { type: "assistant_task"; instruction: string };
export type AssetKind = "note" | "image" | "file";
export type AiMode = "auto" | "fast" | "deep";
export type TalkTone = "friendly" | "close" | "bestie";

/** Unknown or legacy values stay on the original default. */
export function parseTalkTone(value: unknown): TalkTone | null {
  if (value === "friendly" || value === "close" || value === "bestie") return value;
  return null;
}

export function coerceTalkTone(value: unknown): TalkTone {
  return parseTalkTone(value) ?? "friendly";
}

export type PendingAction =
  | { type: "wipe"; expiresAt: string }
  | {
      type: "pick";
      op: "cancel_reminder" | "delete_memory" | "delete_asset";
      ids: string[];
      expiresAt: string;
    }
  | {
      type: "media";
      mediaKind: "file";
      messageId: string | null;
      filename: string;
      mimeType: string;
      blobUrl: string | null;
      blobPathname: string;
      expiresAt: string;
    };

export interface UserRecord {
  lineUserId: string;
  displayName: string | null;
  nickname: string | null;
  tone: TalkTone;
  aiMode: AiMode;
  webSearchEnabled: boolean;
  morningSummaryTime: string;
  morningSummaryEnabled: boolean;
  lastMorningSummaryDate: string | null;
  pendingAction: PendingAction | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserProfilePatch {
  displayName?: string | null;
  nickname?: string | null;
  tone?: TalkTone;
  aiMode?: AiMode;
  webSearchEnabled?: boolean;
}

export interface MessageRecord {
  id: string;
  lineUserId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
}

export interface MemoryRecord {
  id: string;
  lineUserId: string;
  content: string;
  createdAt: Date;
}

export interface ReminderRecord {
  id: string;
  lineUserId: string;
  text: string;
  action?: ScheduledReminderAction | null;
  actionAttempts: number;
  actionLastError: string | null;
  actionResult: string | null;
  nextFireAt: Date | null;
  recurrence: Recurrence | null;
  hour: number;
  minute: number;
  weekday: number | null;
  dayOfMonth: number | null;
  urgent: boolean;
  snoozed: boolean;
  urgentRepings: number;
  status: ReminderStatus;
  lastFiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewReminder {
  lineUserId: string;
  text: string;
  action?: ScheduledReminderAction | null;
  nextFireAt: Date | null;
  recurrence: Recurrence | null;
  hour: number;
  minute: number;
  weekday: number | null;
  dayOfMonth: number | null;
  urgent: boolean;
}

export interface ReminderPatch {
  text?: string;
  action?: ScheduledReminderAction | null;
  actionAttempts?: number;
  actionLastError?: string | null;
  actionResult?: string | null;
  nextFireAt?: Date | null;
  recurrence?: Recurrence | null;
  hour?: number;
  minute?: number;
  weekday?: number | null;
  dayOfMonth?: number | null;
  urgent?: boolean;
  snoozed?: boolean;
  urgentRepings?: number;
  status?: ReminderStatus;
  lastFiredAt?: Date | null;
}

export interface AssetRecord {
  id: string;
  lineUserId: string;
  kind: AssetKind;
  title: string | null;
  filename: string | null;
  mimeType: string | null;
  summary: string | null;
  extractedText: string | null;
  blobUrl: string | null;
  blobPathname: string | null;
  lineMessageId: string | null;
  createdAt: Date;
}

export interface NewAsset {
  lineUserId: string;
  kind: AssetKind;
  title?: string | null;
  filename?: string | null;
  mimeType?: string | null;
  summary?: string | null;
  extractedText?: string | null;
  blobUrl?: string | null;
  blobPathname?: string | null;
  lineMessageId?: string | null;
}

/** One staged LINE image per user. Survives a new serverless invocation. */
export interface PendingImageRecord {
  lineUserId: string;
  lineMessageId: string;
  contentType: string;
  blobUrl: string | null;
  blobPathname: string | null;
  createdAt: Date;
}

export interface NewPendingImage {
  lineUserId: string;
  lineMessageId: string;
  contentType: string;
  blobUrl?: string | null;
  blobPathname?: string | null;
  createdAt: Date;
}

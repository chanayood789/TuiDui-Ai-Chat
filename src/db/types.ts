export type Recurrence = "daily" | "weekly" | "monthly";
export type ReminderStatus = "active" | "done" | "cancelled";
export type AssetKind = "note" | "image" | "file";

export type PendingAction =
  | { type: "wipe"; expiresAt: string }
  | {
      type: "pick";
      op: "cancel_reminder" | "delete_memory" | "delete_asset";
      ids: string[];
      expiresAt: string;
    };

export interface UserRecord {
  lineUserId: string;
  displayName: string | null;
  morningSummaryTime: string;
  morningSummaryEnabled: boolean;
  lastMorningSummaryDate: string | null;
  pendingAction: PendingAction | null;
  createdAt: Date;
  updatedAt: Date;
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

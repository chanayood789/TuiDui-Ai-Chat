import type { ImageQuotaReservationInput, ImageQuotaReservationResult } from "@/src/image-generation/quota";
import type {
  AssetRecord,
  MemoryRecord,
  MessageRecord,
  NewAsset,
  NewPendingImage,
  NewReminder,
  PendingAction,
  PendingImageRecord,
  ReminderPatch,
  ReminderRecord,
  UserProfilePatch,
  UserRecord,
} from "@/src/db/types";

export interface Repository {
  ensureSchema(): Promise<void>;
  withStorageLock<T>(operation: () => Promise<T>): Promise<T>;
  ensureUser(lineUserId: string, defaults: { morningSummaryTime: string }): Promise<UserRecord>;
  setPending(lineUserId: string, pending: PendingAction | null): Promise<void>;
  setMorning(lineUserId: string, patch: { time?: string; enabled?: boolean }): Promise<UserRecord>;
  updateProfile(lineUserId: string, patch: UserProfilePatch): Promise<UserRecord>;
  listMorningUsers(): Promise<UserRecord[]>;
  claimMorningSummary(lineUserId: string, date: string): Promise<boolean>;
  releaseMorningSummary(lineUserId: string, date: string): Promise<void>;
  addMessage(lineUserId: string, role: "user" | "assistant", content: string): Promise<void>;
  recentMessages(lineUserId: string, limit: number): Promise<MessageRecord[]>;
  addMemory(lineUserId: string, content: string): Promise<MemoryRecord>;
  listMemories(lineUserId: string): Promise<MemoryRecord[]>;
  deleteMemory(lineUserId: string, id: string): Promise<boolean>;
  addReminder(input: NewReminder): Promise<ReminderRecord>;
  listReminders(lineUserId: string): Promise<ReminderRecord[]>;
  getReminder(id: string): Promise<ReminderRecord | null>;
  updateReminder(id: string, patch: ReminderPatch): Promise<ReminderRecord | null>;
  listDueReminders(now: Date): Promise<ReminderRecord[]>;
  addAsset(input: NewAsset): Promise<AssetRecord>;
  addImageAsset(input: NewAsset): Promise<{ asset: AssetRecord; created: boolean }>;
  findImageAssetByMessage(lineUserId: string, lineMessageId: string): Promise<AssetRecord | null>;
  listAssets(lineUserId: string): Promise<AssetRecord[]>;
  deleteAsset(lineUserId: string, id: string): Promise<boolean>;
  upsertPendingImage(input: NewPendingImage): Promise<PendingImageRecord>;
  getPendingImage(lineUserId: string): Promise<PendingImageRecord | null>;
  getPendingImageByMessage(lineUserId: string, lineMessageId: string): Promise<PendingImageRecord | null>;
  listPendingImages(lineUserId: string, limit?: number): Promise<PendingImageRecord[]>;
  clearPendingImage(lineUserId: string, lineMessageId?: string): Promise<void>;
  claimDelivery(key: string, reminderId: string): Promise<boolean>;
  releaseDelivery(key: string): Promise<void>;
  claimEvent(key: string): Promise<boolean>;
  releaseEvent(key: string): Promise<void>;
  reserveImageQuota(input: ImageQuotaReservationInput): Promise<ImageQuotaReservationResult>;
  /** Optional: give back a reservation when the Worker refused or failed before producing an image. */
  refundImageQuota?(input: ImageQuotaReservationInput): Promise<void>;
  wipeUser(lineUserId: string): Promise<void>;
}

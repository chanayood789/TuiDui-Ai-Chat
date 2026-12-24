import type { ImageQuotaReservationInput, ImageQuotaReservationResult } from "@/src/image-generation/quota";
import type { Repository } from "@/src/db/repository";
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

function id(): string {
  return crypto.randomUUID();
}

function sortReminders(items: ReminderRecord[]): ReminderRecord[] {
  return [...items].sort((a, b) => {
    if (a.nextFireAt && b.nextFireAt) return a.nextFireAt.getTime() - b.nextFireAt.getTime();
    if (a.nextFireAt) return -1;
    if (b.nextFireAt) return 1;
    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });
}

/** Fast repository used by unit tests and local runs without DATABASE_URL. */
export class MemoryRepository implements Repository {
  users = new Map<string, UserRecord>();
  messages: MessageRecord[] = [];
  memories: MemoryRecord[] = [];
  reminders: ReminderRecord[] = [];
  assets: AssetRecord[] = [];
  pendingImages = new Map<string, PendingImageRecord>();
  deliveries = new Set<string>();
  deliveryClaims = new Map<string, number>();
  events = new Set<string>();
  imageQuotaUsage = new Map<string, { requests: number; centiNeurons: number }>();
  private storageLock: Promise<void> = Promise.resolve();

  async withStorageLock<T>(operation: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.storageLock;
    this.storageLock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async ensureSchema(): Promise<void> {}

  async ensureUser(lineUserId: string, defaults: { morningSummaryTime: string }): Promise<UserRecord> {
    const existing = this.users.get(lineUserId);
    if (existing) return existing;
    const now = new Date();
    const user: UserRecord = {
      lineUserId,
      displayName: null,
      nickname: null,
      tone: "friendly",
      aiMode: "auto",
      webSearchEnabled: true,
      morningSummaryTime: defaults.morningSummaryTime,
      morningSummaryEnabled: true,
      lastMorningSummaryDate: null,
      pendingAction: null,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(lineUserId, user);
    return user;
  }

  async setPending(lineUserId: string, pending: PendingAction | null): Promise<void> {
    const user = this.users.get(lineUserId);
    if (!user) return;
    user.pendingAction = pending;
    user.updatedAt = new Date();
  }

  async updateProfile(lineUserId: string, patch: UserProfilePatch): Promise<UserRecord> {
    const user = this.users.get(lineUserId);
    if (!user) throw new Error("user not found");
    if (patch.displayName !== undefined) user.displayName = patch.displayName;
    if (patch.nickname !== undefined) user.nickname = patch.nickname;
    if (patch.tone !== undefined) user.tone = patch.tone;
    if (patch.aiMode !== undefined) user.aiMode = patch.aiMode;
    if (patch.webSearchEnabled !== undefined) user.webSearchEnabled = patch.webSearchEnabled;
    user.updatedAt = new Date();
    return user;
  }

  async setMorning(lineUserId: string, patch: { time?: string; enabled?: boolean }): Promise<UserRecord> {
    const user = this.users.get(lineUserId);
    if (!user) throw new Error("user not found");
    if (patch.time !== undefined) user.morningSummaryTime = patch.time;
    if (patch.enabled !== undefined) user.morningSummaryEnabled = patch.enabled;
    user.updatedAt = new Date();
    return user;
  }

  async listMorningUsers(): Promise<UserRecord[]> {
    return [...this.users.values()].filter((user) => user.morningSummaryEnabled);
  }

  async claimMorningSummary(lineUserId: string, date: string): Promise<boolean> {
    const user = this.users.get(lineUserId);
    if (!user || !user.morningSummaryEnabled) return false;
    if (user.lastMorningSummaryDate === date) return false;
    user.lastMorningSummaryDate = date;
    user.updatedAt = new Date();
    return true;
  }

  async releaseMorningSummary(lineUserId: string, date: string): Promise<void> {
    const user = this.users.get(lineUserId);
    if (!user) return;
    if (user.lastMorningSummaryDate === date) user.lastMorningSummaryDate = null;
  }

  async addMessage(lineUserId: string, role: "user" | "assistant", content: string): Promise<void> {
    this.messages.push({
      id: id(),
      lineUserId,
      role,
      content: content.slice(0, 4000),
      createdAt: new Date(),
    });
    const mine = this.messages.filter((message) => message.lineUserId === lineUserId);
    if (mine.length > 30) {
      const keep = new Set(mine.slice(-30).map((message) => message.id));
      this.messages = this.messages.filter((message) => message.lineUserId !== lineUserId || keep.has(message.id));
    }
  }

  async recentMessages(lineUserId: string, limit: number): Promise<MessageRecord[]> {
    return this.messages.filter((message) => message.lineUserId === lineUserId).slice(-limit);
  }

  async addMemory(lineUserId: string, content: string): Promise<MemoryRecord> {
    const memory: MemoryRecord = { id: id(), lineUserId, content, createdAt: new Date() };
    this.memories.push(memory);
    return memory;
  }

  async listMemories(lineUserId: string): Promise<MemoryRecord[]> {
    return this.memories
      .filter((memory) => memory.lineUserId === lineUserId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 200);
  }

  async deleteMemory(lineUserId: string, memoryId: string): Promise<boolean> {
    const before = this.memories.length;
    this.memories = this.memories.filter((memory) => !(memory.id === memoryId && memory.lineUserId === lineUserId));
    return this.memories.length < before;
  }

  async addReminder(input: NewReminder): Promise<ReminderRecord> {
    const now = new Date();
    const reminder: ReminderRecord = {
      id: id(),
      lineUserId: input.lineUserId,
      text: input.text,
      action: input.action ?? null,
      actionAttempts: 0,
      actionLastError: null,
      actionResult: null,
      nextFireAt: input.nextFireAt,
      recurrence: input.recurrence,
      hour: input.hour,
      minute: input.minute,
      weekday: input.weekday,
      dayOfMonth: input.dayOfMonth,
      urgent: input.urgent,
      snoozed: false,
      urgentRepings: 0,
      status: "active",
      lastFiredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.reminders.push(reminder);
    return reminder;
  }

  async listReminders(lineUserId: string): Promise<ReminderRecord[]> {
    return sortReminders(this.reminders.filter((reminder) => reminder.lineUserId === lineUserId && reminder.status === "active"));
  }

  async getReminder(reminderId: string): Promise<ReminderRecord | null> {
    return this.reminders.find((reminder) => reminder.id === reminderId) ?? null;
  }

  async updateReminder(reminderId: string, patch: ReminderPatch): Promise<ReminderRecord | null> {
    const reminder = this.reminders.find((item) => item.id === reminderId);
    if (!reminder) return null;
    Object.assign(reminder, patch, { updatedAt: new Date() });
    return reminder;
  }

  async listDueReminders(now: Date): Promise<ReminderRecord[]> {
    return this.reminders.filter(
      (reminder) => reminder.status === "active" && reminder.nextFireAt !== null && reminder.nextFireAt.getTime() <= now.getTime(),
    );
  }

  async addAsset(input: NewAsset): Promise<AssetRecord> {
    const asset: AssetRecord = {
      id: id(),
      lineUserId: input.lineUserId,
      kind: input.kind,
      title: input.title ?? null,
      filename: input.filename ?? null,
      mimeType: input.mimeType ?? null,
      summary: input.summary ?? null,
      extractedText: input.extractedText ?? null,
      blobUrl: input.blobUrl ?? null,
      blobPathname: input.blobPathname ?? null,
      lineMessageId: input.lineMessageId ?? null,
      createdAt: new Date(),
    };
    this.assets.push(asset);
    return asset;
  }

  async findImageAssetByMessage(lineUserId: string, lineMessageId: string): Promise<AssetRecord | null> {
    return (
      this.assets.find(
        (asset) => asset.lineUserId === lineUserId && asset.kind === "image" && asset.lineMessageId === lineMessageId,
      ) ?? null
    );
  }

  async addImageAsset(input: NewAsset): Promise<{ asset: AssetRecord; created: boolean }> {
    if (input.lineMessageId) {
      const existing = await this.findImageAssetByMessage(input.lineUserId, input.lineMessageId);
      if (existing) return { asset: existing, created: false };
    }
    return { asset: await this.addAsset(input), created: true };
  }

  async upsertPendingImage(input: NewPendingImage): Promise<PendingImageRecord> {
    const record: PendingImageRecord = {
      lineUserId: input.lineUserId,
      lineMessageId: input.lineMessageId,
      contentType: input.contentType,
      blobUrl: input.blobUrl ?? null,
      blobPathname: input.blobPathname ?? null,
      createdAt: input.createdAt,
    };
    this.pendingImages.set(`${input.lineUserId}:${input.lineMessageId}`, record);
    return record;
  }

  async getPendingImage(lineUserId: string): Promise<PendingImageRecord | null> {
    return (await this.listPendingImages(lineUserId, 1))[0] ?? null;
  }

  async getPendingImageByMessage(lineUserId: string, lineMessageId: string): Promise<PendingImageRecord | null> {
    return this.pendingImages.get(`${lineUserId}:${lineMessageId}`) ?? null;
  }

  async listPendingImages(lineUserId: string, limit = 10): Promise<PendingImageRecord[]> {
    return [...this.pendingImages.values()]
      .filter((item) => item.lineUserId === lineUserId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, Math.max(1, Math.min(50, limit)));
  }

  async clearPendingImage(lineUserId: string, lineMessageId?: string): Promise<void> {
    if (lineMessageId) {
      this.pendingImages.delete(`${lineUserId}:${lineMessageId}`);
      return;
    }
    for (const [key, item] of this.pendingImages) {
      if (item.lineUserId === lineUserId) this.pendingImages.delete(key);
    }
  }

  async listAssets(lineUserId: string): Promise<AssetRecord[]> {
    return this.assets
      .filter((asset) => asset.lineUserId === lineUserId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 200);
  }

  async deleteAsset(lineUserId: string, assetId: string): Promise<boolean> {
    const before = this.assets.length;
    this.assets = this.assets.filter((asset) => !(asset.id === assetId && asset.lineUserId === lineUserId));
    return this.assets.length < before;
  }

  async claimDelivery(key: string, _reminderId: string): Promise<boolean> {
    const claimedAt = this.deliveryClaims.get(key);
    if (this.deliveries.has(key) && claimedAt !== undefined && Date.now() - claimedAt < 10 * 60_000) return false;
    this.deliveries.add(key);
    this.deliveryClaims.set(key, Date.now());
    return true;
  }

  async releaseDelivery(key: string): Promise<void> {
    this.deliveries.delete(key);
    this.deliveryClaims.delete(key);
  }

  async claimEvent(key: string): Promise<boolean> {
    if (this.events.has(key)) return false;
    this.events.add(key);
    return true;
  }

  async releaseEvent(key: string): Promise<void> {
    this.events.delete(key);
  }

  async reserveImageQuota(input: ImageQuotaReservationInput): Promise<ImageQuotaReservationResult> {
    const globalKey = input.utcDate + ":__global__";
    const userKey = input.utcDate + ":user:" + input.lineUserId;
    const globalCurrent = this.imageQuotaUsage.get(globalKey) ?? { requests: 0, centiNeurons: 0 };
    const userCurrent = this.imageQuotaUsage.get(userKey) ?? { requests: 0, centiNeurons: 0 };
    if (globalCurrent.centiNeurons + input.costCentiNeurons > input.globalLimitCentiNeurons) {
      return {
        allowed: false,
        reason: "global_cap",
        utcDate: input.utcDate,
        costCentiNeurons: input.costCentiNeurons,
      };
    }
    if (userCurrent.centiNeurons + input.costCentiNeurons > input.userLimitCentiNeurons) {
      return {
        allowed: false,
        reason: "user_cap",
        utcDate: input.utcDate,
        costCentiNeurons: input.costCentiNeurons,
      };
    }
    const nextGlobal = {
      requests: globalCurrent.requests + 1,
      centiNeurons: globalCurrent.centiNeurons + input.costCentiNeurons,
    };
    const nextUser = {
      requests: userCurrent.requests + 1,
      centiNeurons: userCurrent.centiNeurons + input.costCentiNeurons,
    };
    this.imageQuotaUsage.set(globalKey, nextGlobal);
    this.imageQuotaUsage.set(userKey, nextUser);
    return {
      allowed: true,
      utcDate: input.utcDate,
      costCentiNeurons: input.costCentiNeurons,
      globalUsedCentiNeurons: nextGlobal.centiNeurons,
      userUsedCentiNeurons: nextUser.centiNeurons,
    };
  }

  async refundImageQuota(input: ImageQuotaReservationInput): Promise<void> {
    for (const key of [input.utcDate + ":__global__", input.utcDate + ":user:" + input.lineUserId]) {
      const current = this.imageQuotaUsage.get(key);
      if (!current) continue;
      this.imageQuotaUsage.set(key, {
        requests: Math.max(current.requests - 1, 0),
        centiNeurons: Math.max(current.centiNeurons - input.costCentiNeurons, 0),
      });
    }
  }

  async wipeUser(lineUserId: string): Promise<void> {
    const reminderIds = new Set(this.reminders.filter((reminder) => reminder.lineUserId === lineUserId).map((reminder) => reminder.id));
    for (const key of [...this.deliveries]) {
      const reminderId = key.split("@")[0];
      if (reminderId && reminderIds.has(reminderId)) { this.deliveries.delete(key); this.deliveryClaims.delete(key); }
    }
    this.users.delete(lineUserId);
    this.messages = this.messages.filter((message) => message.lineUserId !== lineUserId);
    this.memories = this.memories.filter((memory) => memory.lineUserId !== lineUserId);
    this.reminders = this.reminders.filter((reminder) => reminder.lineUserId !== lineUserId);
    this.assets = this.assets.filter((asset) => asset.lineUserId !== lineUserId);
    for (const [key, image] of this.pendingImages) {
      if (image.lineUserId === lineUserId) this.pendingImages.delete(key);
    }
  }
}

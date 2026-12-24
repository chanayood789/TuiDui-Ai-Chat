import { Pool, type PoolClient, type QueryResultRow } from "pg";
import type { Repository } from "@/src/db/repository";
import { SCHEMA_STATEMENTS } from "@/src/db/schema";
import {
  coerceTalkTone,
  type AiMode,
  type AssetKind,
  type AssetRecord,
  type MemoryRecord,
  type MessageRecord,
  type NewAsset,
  type PendingAction,
  type PendingImageRecord,
  type ReminderRecord,
  type ReminderStatus,
  type ScheduledReminderAction,
  type TalkTone,
  type UserRecord,
} from "@/src/db/types";

const ADVISORY_LOCK = 84216421;
const IMAGE_QUOTA_ADVISORY_LOCK = 84216422;

function asDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  return value instanceof Date ? value : new Date(value);
}

function requiredDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function parsePending(value: unknown): PendingAction | null {
  if (!value) return null;
  const obj = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  if (!obj || typeof obj !== "object" || !("type" in obj)) return null;
  const pending = obj as PendingAction;
  if (pending.type !== "wipe" && pending.type !== "pick" && pending.type !== "media") return null;
  return pending;
}

function asTone(value: unknown): TalkTone {
  return coerceTalkTone(value);
}

function asAiMode(value: unknown): AiMode {
  return value === "fast" || value === "deep" || value === "auto" ? value : "auto";
}

function mapUser(row: QueryResultRow): UserRecord {
  return {
    lineUserId: String(row.line_user_id),
    displayName: (row.display_name as string | null) ?? null,
    nickname: (row.nickname as string | null) ?? null,
    tone: asTone(row.tone),
    aiMode: asAiMode(row.ai_mode),
    webSearchEnabled: row.web_search_enabled == null ? true : Boolean(row.web_search_enabled),
    morningSummaryTime: String(row.morning_summary_time),
    morningSummaryEnabled: Boolean(row.morning_summary_enabled),
    lastMorningSummaryDate: (row.last_morning_summary_date as string | null) ?? null,
    pendingAction: parsePending(row.pending_action),
    createdAt: requiredDate(row.created_at as Date | string),
    updatedAt: requiredDate(row.updated_at as Date | string),
  };
}

function mapMessage(row: QueryResultRow): MessageRecord {
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    role: row.role === "assistant" ? "assistant" : "user",
    content: String(row.content),
    createdAt: requiredDate(row.created_at as Date | string),
  };
}

function mapMemory(row: QueryResultRow): MemoryRecord {
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    content: String(row.content),
    createdAt: requiredDate(row.created_at as Date | string),
  };
}

function mapReminder(row: QueryResultRow): ReminderRecord {
  const recurrence = row.recurrence;
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    text: String(row.text),
    action: (() => {
      let value: unknown = row.action;
      if (typeof value === "string") {
        try { value = JSON.parse(value) as unknown; } catch { return null; }
      }
      if (!value || typeof value !== "object" || !("type" in value)) return null;
      const candidate = value as Record<string, unknown>;
      if ((candidate.type === "youtube_latest" || candidate.type === "sports_latest_result") &&
          typeof candidate.query === "string" && candidate.query.length > 0) {
        return candidate as ScheduledReminderAction;
      }
      if (candidate.type === "assistant_task" && typeof candidate.instruction === "string" &&
          candidate.instruction.length > 0) {
        return candidate as ScheduledReminderAction;
      }
      return null;
    })(),
    actionAttempts: Number(row.action_attempts ?? 0),
    actionLastError: (row.action_last_error as string | null) ?? null,
    actionResult: (row.action_result as string | null) ?? null,
    nextFireAt: asDate(row.next_fire_at as Date | string | null),
    recurrence: recurrence === "daily" || recurrence === "weekly" || recurrence === "monthly" ? recurrence : null,
    hour: Number(row.hour),
    minute: Number(row.minute),
    weekday: row.weekday == null ? null : Number(row.weekday),
    dayOfMonth: row.day_of_month == null ? null : Number(row.day_of_month),
    urgent: Boolean(row.urgent),
    snoozed: Boolean(row.snoozed),
    urgentRepings: Number(row.urgent_repings ?? 0),
    status: (row.status as ReminderStatus) ?? "active",
    lastFiredAt: asDate(row.last_fired_at as Date | string | null),
    createdAt: requiredDate(row.created_at as Date | string),
    updatedAt: requiredDate(row.updated_at as Date | string),
  };
}

function mapPendingImage(row: QueryResultRow): PendingImageRecord {
  return {
    lineUserId: String(row.line_user_id),
    lineMessageId: String(row.line_message_id),
    contentType: String(row.content_type || "image/jpeg"),
    blobUrl: (row.blob_url as string | null) ?? null,
    blobPathname: (row.blob_pathname as string | null) ?? null,
    createdAt: requiredDate(row.created_at as Date | string),
  };
}

function mapAsset(row: QueryResultRow): AssetRecord {
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    kind: row.kind as AssetKind,
    title: (row.title as string | null) ?? null,
    filename: (row.filename as string | null) ?? null,
    mimeType: (row.mime_type as string | null) ?? null,
    summary: (row.summary as string | null) ?? null,
    extractedText: (row.extracted_text as string | null) ?? null,
    blobUrl: (row.blob_url as string | null) ?? null,
    blobPathname: (row.blob_pathname as string | null) ?? null,
    lineMessageId: (row.line_message_id as string | null) ?? null,
    createdAt: requiredDate(row.created_at as Date | string),
  };
}

let sharedPool: Pool | null = null;

function isLocalDatabase(databaseUrl: string): boolean {
  return /localhost|127\.0\.0\.1/.test(databaseUrl);
}

/** Remove sslmode from the URL so the explicit TLS policy below is authoritative. */
export function stripSslMode(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    if (!url.searchParams.has("sslmode")) return databaseUrl;
    url.searchParams.delete("sslmode");
    return url.toString();
  } catch {
    return databaseUrl
      .replace(/([?&])sslmode=[^&]*&/g, "$1")
      .replace(/([?&])sslmode=[^&]*$/g, "")
      .replace(/\?$/, "");
  }
}

export function postgresPoolConfig(databaseUrl: string, rejectUnauthorized = false): {
  connectionString: string;
  max: number;
  connectionTimeoutMillis: number;
  ssl?: { rejectUnauthorized: boolean };
} {
  const local = isLocalDatabase(databaseUrl);
  return {
    connectionString: local ? databaseUrl : stripSslMode(databaseUrl),
    max: 3,
    connectionTimeoutMillis: 10_000,
    ...(local ? {} : { ssl: { rejectUnauthorized } }),
  };
}

export function getPool(databaseUrl: string): Pool {
  if (!sharedPool) {
    const verifyTls = process.env.PGSSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "true";
    sharedPool = new Pool(postgresPoolConfig(databaseUrl, verifyTls));
  }
  return sharedPool;
}

/** Lightweight read-only probe used by readiness monitoring; does not initialize or mutate schema. */
export async function checkDatabaseConnection(databaseUrl: string): Promise<void> {
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  await getPool(databaseUrl).query("SELECT 1");
}

async function initSchema(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK]);
  try {
    for (const statement of SCHEMA_STATEMENTS) {
      await client.query(statement);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK]);
  }
}

export function createPostgresRepository(databaseUrl: string): Repository {
  const pool = getPool(databaseUrl);
  let ready: Promise<void> | null = null;

  const ensure = async (): Promise<void> => {
    ready ??= (async () => {
      const client = await pool.connect();
      try {
        await initSchema(client);
      } finally {
        client.release();
      }
    })();
    return ready;
  };

  const insertAsset = async (input: NewAsset): Promise<AssetRecord> => {
    await ensure();
    const result = await pool.query(
      `INSERT INTO assets (
         id, line_user_id, kind, title, filename, mime_type, summary, extracted_text, blob_url, blob_pathname, line_message_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.lineUserId,
        input.kind,
        input.title ?? null,
        input.filename ?? null,
        input.mimeType ?? null,
        input.summary ?? null,
        input.extractedText ?? null,
        input.blobUrl ?? null,
        input.blobPathname ?? null,
        input.lineMessageId ?? null,
      ],
    );
    return mapAsset(result.rows[0]);
  };

  return {
    async ensureSchema() {
      await ensure();
    },

    async withStorageLock<T>(operation: () => Promise<T>): Promise<T> {
      await ensure();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [84216422]);
        const result = await operation();
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async ensureUser(lineUserId, defaults) {
      await ensure();
      await pool.query(
        `INSERT INTO users (line_user_id, morning_summary_time)
         VALUES ($1, $2)
         ON CONFLICT (line_user_id) DO NOTHING`,
        [lineUserId, defaults.morningSummaryTime],
      );
      const result = await pool.query("SELECT * FROM users WHERE line_user_id = $1", [lineUserId]);
      return mapUser(result.rows[0]);
    },

    async setPending(lineUserId, pending) {
      await ensure();
      await pool.query("UPDATE users SET pending_action = $2::jsonb, updated_at = NOW() WHERE line_user_id = $1", [
        lineUserId,
        pending ? JSON.stringify(pending) : null,
      ]);
    },

    async updateProfile(lineUserId, patch) {
      await ensure();
      const currentResult = await pool.query("SELECT * FROM users WHERE line_user_id = $1", [lineUserId]);
      if (!currentResult.rows[0]) throw new Error("user not found");
      const current = mapUser(currentResult.rows[0]);
      const result = await pool.query(
        `UPDATE users
         SET display_name = $2,
             nickname = $3,
             tone = $4,
             ai_mode = $5,
             web_search_enabled = $6,
             updated_at = NOW()
         WHERE line_user_id = $1
         RETURNING *`,
        [
          lineUserId,
          patch.displayName !== undefined ? patch.displayName : current.displayName,
          patch.nickname !== undefined ? patch.nickname : current.nickname,
          patch.tone ?? current.tone,
          patch.aiMode ?? current.aiMode,
          patch.webSearchEnabled ?? current.webSearchEnabled,
        ],
      );
      if (!result.rows[0]) throw new Error("user not found");
      return mapUser(result.rows[0]);
    },

    async setMorning(lineUserId, patch) {
      await ensure();
      const result = await pool.query(
        `UPDATE users
         SET morning_summary_time = COALESCE($2, morning_summary_time),
             morning_summary_enabled = COALESCE($3, morning_summary_enabled),
             updated_at = NOW()
         WHERE line_user_id = $1
         RETURNING *`,
        [lineUserId, patch.time ?? null, patch.enabled ?? null],
      );
      if (!result.rows[0]) throw new Error("user not found");
      return mapUser(result.rows[0]);
    },

    async listMorningUsers() {
      await ensure();
      const result = await pool.query("SELECT * FROM users WHERE morning_summary_enabled = TRUE");
      return result.rows.map(mapUser);
    },

    async claimMorningSummary(lineUserId, date) {
      await ensure();
      const result = await pool.query(
        `UPDATE users
         SET last_morning_summary_date = $2, updated_at = NOW()
         WHERE line_user_id = $1
           AND morning_summary_enabled = TRUE
           AND last_morning_summary_date IS DISTINCT FROM $2
         RETURNING line_user_id`,
        [lineUserId, date],
      );
      return result.rowCount === 1;
    },

    async releaseMorningSummary(lineUserId, date) {
      await ensure();
      await pool.query(
        `UPDATE users
         SET last_morning_summary_date = NULL, updated_at = NOW()
         WHERE line_user_id = $1 AND last_morning_summary_date = $2`,
        [lineUserId, date],
      );
    },

    async addMessage(lineUserId, role, content) {
      await ensure();
      await pool.query("INSERT INTO messages (id, line_user_id, role, content) VALUES ($1, $2, $3, $4)", [
        crypto.randomUUID(),
        lineUserId,
        role,
        content.slice(0, 4000),
      ]);
      await pool.query(
        `DELETE FROM messages
         WHERE line_user_id = $1
           AND id NOT IN (
             SELECT id FROM messages WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT 30
           )`,
        [lineUserId],
      );
    },

    async recentMessages(lineUserId, limit) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM messages WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT $2",
        [lineUserId, limit],
      );
      return result.rows.map(mapMessage).reverse();
    },

    async addMemory(lineUserId, content) {
      await ensure();
      const result = await pool.query(
        "INSERT INTO memories (id, line_user_id, content) VALUES ($1, $2, $3) RETURNING *",
        [crypto.randomUUID(), lineUserId, content],
      );
      return mapMemory(result.rows[0]);
    },

    async listMemories(lineUserId) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM memories WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT 200",
        [lineUserId],
      );
      return result.rows.map(mapMemory);
    },

    async deleteMemory(lineUserId, memoryId) {
      await ensure();
      const result = await pool.query("DELETE FROM memories WHERE id = $1 AND line_user_id = $2", [memoryId, lineUserId]);
      return (result.rowCount ?? 0) > 0;
    },

    async addReminder(input) {
      await ensure();
      const result = await pool.query(
        `INSERT INTO reminders (
           id, line_user_id, text, action, next_fire_at, recurrence, hour, minute, weekday, day_of_month, urgent
         ) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          crypto.randomUUID(),
          input.lineUserId,
          input.text,
          input.action ? JSON.stringify(input.action) : null,
          input.nextFireAt,
          input.recurrence,
          input.hour,
          input.minute,
          input.weekday,
          input.dayOfMonth,
          input.urgent,
        ],
      );
      return mapReminder(result.rows[0]);
    },

    async listReminders(lineUserId) {
      await ensure();
      const result = await pool.query(
        `SELECT * FROM reminders
         WHERE line_user_id = $1 AND status = 'active'
         ORDER BY next_fire_at ASC NULLS LAST, updated_at DESC`,
        [lineUserId],
      );
      return result.rows.map(mapReminder);
    },

    async getReminder(reminderId) {
      await ensure();
      const result = await pool.query("SELECT * FROM reminders WHERE id = $1", [reminderId]);
      return result.rows[0] ? mapReminder(result.rows[0]) : null;
    },

    async updateReminder(reminderId, patch) {
      await ensure();
      const sets: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (patch.text !== undefined) add("text", patch.text);
      if (patch.action !== undefined) add("action", patch.action ? JSON.stringify(patch.action) : null);
      if (patch.actionAttempts !== undefined) add("action_attempts", patch.actionAttempts);
      if (patch.actionLastError !== undefined) add("action_last_error", patch.actionLastError);
      if (patch.actionResult !== undefined) add("action_result", patch.actionResult);
      if (patch.nextFireAt !== undefined) add("next_fire_at", patch.nextFireAt);
      if (patch.recurrence !== undefined) add("recurrence", patch.recurrence);
      if (patch.hour !== undefined) add("hour", patch.hour);
      if (patch.minute !== undefined) add("minute", patch.minute);
      if (patch.weekday !== undefined) add("weekday", patch.weekday);
      if (patch.dayOfMonth !== undefined) add("day_of_month", patch.dayOfMonth);
      if (patch.urgent !== undefined) add("urgent", patch.urgent);
      if (patch.snoozed !== undefined) add("snoozed", patch.snoozed);
      if (patch.urgentRepings !== undefined) add("urgent_repings", patch.urgentRepings);
      if (patch.status !== undefined) add("status", patch.status);
      if (patch.lastFiredAt !== undefined) add("last_fired_at", patch.lastFiredAt);
      add("updated_at", new Date());
      values.push(reminderId);
      const result = await pool.query(
        `UPDATE reminders SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING *`,
        values,
      );
      return result.rows[0] ? mapReminder(result.rows[0]) : null;
    },

    async listDueReminders(now) {
      await ensure();
      const result = await pool.query(
        `SELECT * FROM reminders
         WHERE status = 'active' AND next_fire_at IS NOT NULL AND next_fire_at <= $1
         ORDER BY next_fire_at ASC`,
        [now],
      );
      return result.rows.map(mapReminder);
    },

    async addAsset(input) {
      return insertAsset(input);
    },

    async findImageAssetByMessage(lineUserId, lineMessageId) {
      await ensure();
      const result = await pool.query(
        `SELECT * FROM assets
         WHERE line_user_id = $1 AND line_message_id = $2 AND kind = 'image'
         ORDER BY created_at ASC
         LIMIT 1`,
        [lineUserId, lineMessageId],
      );
      return result.rows[0] ? mapAsset(result.rows[0]) : null;
    },

    async addImageAsset(input) {
      await ensure();
      if (input.lineMessageId) {
        const existing = await pool.query(
          `SELECT * FROM assets
           WHERE line_user_id = $1 AND line_message_id = $2 AND kind = 'image'
           ORDER BY created_at ASC
           LIMIT 1`,
          [input.lineUserId, input.lineMessageId],
        );
        if (existing.rows[0]) return { asset: mapAsset(existing.rows[0]), created: false as const };
      }
      return { asset: await insertAsset(input), created: true as const };
    },

    async upsertPendingImage(input) {
      await ensure();
      const result = await pool.query(
        `INSERT INTO pending_images (
           line_user_id, line_message_id, content_type, blob_url, blob_pathname, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (line_user_id, line_message_id) DO UPDATE SET
           content_type = EXCLUDED.content_type,
           blob_url = EXCLUDED.blob_url,
           blob_pathname = EXCLUDED.blob_pathname,
           created_at = EXCLUDED.created_at
         RETURNING *`,
        [
          input.lineUserId,
          input.lineMessageId,
          input.contentType,
          input.blobUrl ?? null,
          input.blobPathname ?? null,
          input.createdAt,
        ],
      );
      return mapPendingImage(result.rows[0]);
    },

    async getPendingImage(lineUserId) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM pending_images WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT 1",
        [lineUserId],
      );
      return result.rows[0] ? mapPendingImage(result.rows[0]) : null;
    },

    async getPendingImageByMessage(lineUserId, lineMessageId) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM pending_images WHERE line_user_id = $1 AND line_message_id = $2 LIMIT 1",
        [lineUserId, lineMessageId],
      );
      return result.rows[0] ? mapPendingImage(result.rows[0]) : null;
    },

    async listPendingImages(lineUserId, limit = 10) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM pending_images WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT $2",
        [lineUserId, Math.max(1, Math.min(50, limit))],
      );
      return result.rows.map(mapPendingImage);
    },

    async clearPendingImage(lineUserId, lineMessageId) {
      await ensure();
      if (lineMessageId) {
        await pool.query("DELETE FROM pending_images WHERE line_user_id = $1 AND line_message_id = $2", [
          lineUserId,
          lineMessageId,
        ]);
        return;
      }
      await pool.query("DELETE FROM pending_images WHERE line_user_id = $1", [lineUserId]);
    },

    async listAssets(lineUserId) {
      await ensure();
      const result = await pool.query(
        "SELECT * FROM assets WHERE line_user_id = $1 ORDER BY created_at DESC LIMIT 200",
        [lineUserId],
      );
      return result.rows.map(mapAsset);
    },

    async deleteAsset(lineUserId, assetId) {
      await ensure();
      const result = await pool.query("DELETE FROM assets WHERE id = $1 AND line_user_id = $2", [assetId, lineUserId]);
      return (result.rowCount ?? 0) > 0;
    },

    async claimDelivery(key, reminderId) {
      await ensure();
      const result = await pool.query(
        `INSERT INTO reminder_deliveries (delivery_key, reminder_id)
         VALUES ($1, $2)
         ON CONFLICT (delivery_key) DO UPDATE
         SET created_at = NOW()
         WHERE reminder_deliveries.created_at < NOW() - INTERVAL '10 minutes'
         RETURNING delivery_key`,
        [key, reminderId],
      );
      return (result.rowCount ?? 0) === 1;
    },

    async releaseDelivery(key) {
      await ensure();
      await pool.query("DELETE FROM reminder_deliveries WHERE delivery_key = $1", [key]);
    },

    async claimEvent(key) {
      await ensure();
      const result = await pool.query(
        `INSERT INTO processed_events (event_key) VALUES ($1)
         ON CONFLICT (event_key) DO NOTHING
         RETURNING event_key`,
        [key],
      );
      return (result.rowCount ?? 0) === 1;
    },

    async releaseEvent(key) {
      await ensure();
      await pool.query("DELETE FROM processed_events WHERE event_key = $1", [key]);
    },

    async reserveImageQuota(input) {
      await ensure();
      const globalScope = "__global__";
      const userScope = "user:" + input.lineUserId;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [IMAGE_QUOTA_ADVISORY_LOCK]);
        const current = await client.query(
          `SELECT scope, centi_neurons
           FROM image_generation_daily_usage
           WHERE utc_date = $1 AND scope IN ($2, $3)`,
          [input.utcDate, globalScope, userScope],
        );
        let globalUsed = 0;
        let userUsed = 0;
        for (const row of current.rows) {
          const used = Number(row.centi_neurons ?? 0);
          if (row.scope === globalScope) globalUsed = used;
          if (row.scope === userScope) userUsed = used;
        }
        if (globalUsed + input.costCentiNeurons > input.globalLimitCentiNeurons) {
          await client.query("ROLLBACK");
          return {
            allowed: false,
            reason: "global_cap",
            utcDate: input.utcDate,
            costCentiNeurons: input.costCentiNeurons,
          };
        }
        if (userUsed + input.costCentiNeurons > input.userLimitCentiNeurons) {
          await client.query("ROLLBACK");
          return {
            allowed: false,
            reason: "user_cap",
            utcDate: input.utcDate,
            costCentiNeurons: input.costCentiNeurons,
          };
        }
        const upsertSql = `INSERT INTO image_generation_daily_usage (utc_date, scope, requests, centi_neurons, updated_at)
          VALUES ($1, $2, 1, $3, NOW())
          ON CONFLICT (utc_date, scope) DO UPDATE SET
            requests = image_generation_daily_usage.requests + 1,
            centi_neurons = image_generation_daily_usage.centi_neurons + EXCLUDED.centi_neurons,
            updated_at = NOW()`;
        await client.query(upsertSql, [input.utcDate, globalScope, input.costCentiNeurons]);
        await client.query(upsertSql, [input.utcDate, userScope, input.costCentiNeurons]);
        await client.query("COMMIT");
        return {
          allowed: true,
          utcDate: input.utcDate,
          costCentiNeurons: input.costCentiNeurons,
          globalUsedCentiNeurons: globalUsed + input.costCentiNeurons,
          userUsedCentiNeurons: userUsed + input.costCentiNeurons,
        };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async refundImageQuota(input) {
      await ensure();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [IMAGE_QUOTA_ADVISORY_LOCK]);
        await client.query(
          `UPDATE image_generation_daily_usage
           SET centi_neurons = GREATEST(centi_neurons - $3, 0),
               requests = GREATEST(requests - 1, 0),
               updated_at = NOW()
           WHERE utc_date = $1 AND scope IN ($2, $4)`,
          [input.utcDate, "__global__", input.costCentiNeurons, "user:" + input.lineUserId],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async wipeUser(lineUserId) {
      await ensure();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `DELETE FROM reminder_deliveries
           WHERE reminder_id IN (SELECT id FROM reminders WHERE line_user_id = $1)`,
          [lineUserId],
        );
        await client.query("DELETE FROM users WHERE line_user_id = $1", [lineUserId]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

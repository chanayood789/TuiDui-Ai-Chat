import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { AppConfig } from "@/src/config";
import { getPool } from "@/src/db/postgres";
import { savePrivateBackup } from "@/src/files/store";
import { recordOpsEvent } from "@/src/ops/monitor";

const BACKUP_TABLES = [
  "users",
  "messages",
  "memories",
  "reminders",
  "assets",
  "pending_images",
  "reminder_deliveries",
  "processed_events",
  "ops_events",
] as const;
const MAX_RAW_BYTES = 40 * 1024 * 1024;
const MAX_COMPRESSED_BYTES = 30 * 1024 * 1024;

function bangkokDateKey(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function encryptBackup(bytes: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([Buffer.from("TDBK01"), salt, iv, cipher.getAuthTag(), ciphertext]);
}

export type BackupResult =
  | { status: "stored"; pathname: string; pruned: number; bytes: number }
  | { status: "skipped"; reason: "not_configured" | "already_done_or_waiting" };

export async function runDailyDatabaseBackup(config: AppConfig, now = new Date()): Promise<BackupResult> {
  const r2Ready = Boolean(config.r2AccountId && config.r2AccessKeyId && config.r2SecretAccessKey && config.r2BucketName);
  if (!config.backupEncryptionKey || !r2Ready) return { status: "skipped", reason: "not_configured" };

  const pool = getPool(config.databaseUrl);
  const dateKey = bangkokDateKey(now);
  const claim = await pool.query(
    `INSERT INTO backup_runs (date_key, status, attempts, next_attempt_at)
     VALUES ($1, 'running', 1, NOW() + INTERVAL '15 minutes')
     ON CONFLICT (date_key) DO UPDATE SET
       status = 'running',
       attempts = backup_runs.attempts + 1,
       next_attempt_at = NOW() + INTERVAL '15 minutes',
       last_error = NULL,
       updated_at = NOW()
     WHERE backup_runs.status <> 'success'
       AND backup_runs.attempts < 4
       AND backup_runs.next_attempt_at <= NOW()
     RETURNING attempts`,
    [dateKey],
  );
  if (claim.rowCount !== 1) return { status: "skipped", reason: "already_done_or_waiting" };

  try {
    const tables: Record<string, unknown[]> = {};
    let rawBytes = 0;
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      for (const table of BACKUP_TABLES) {
        const result = await client.query(`SELECT * FROM ${table}`);
        tables[table] = result.rows;
        rawBytes += Buffer.byteLength(JSON.stringify(result.rows));
        if (rawBytes > MAX_RAW_BYTES) throw new Error("database backup exceeds the 40 MB safety limit");
      }
      await client.query("COMMIT");
    } catch (snapshotError) {
      await client.query("ROLLBACK");
      throw snapshotError;
    } finally {
      client.release();
    }
    const snapshot = Buffer.from(JSON.stringify({
      format: "tuidui-postgres-json-v1",
      createdAt: now.toISOString(),
      dateKey,
      tables,
    }));
    const compressed = gzipSync(snapshot, { level: 6 });
    if (compressed.byteLength > MAX_COMPRESSED_BYTES) throw new Error("compressed backup exceeds the 30 MB safety limit");
    const encrypted = encryptBackup(compressed, config.backupEncryptionKey);
    const saved = await savePrivateBackup(config, encrypted, dateKey);
    await pool.query(
      "UPDATE backup_runs SET status = 'success', object_key = $2, last_error = NULL, updated_at = NOW() WHERE date_key = $1",
      [dateKey, saved.pathname],
    );
    await recordOpsEvent({
      kind: "backup:daily",
      status: "ok",
      details: { dateKey, bytes: encrypted.byteLength, pruned: saved.pruned },
    });
    return { status: "stored", pathname: saved.pathname, pruned: saved.pruned, bytes: encrypted.byteLength };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown backup failure";
    await pool.query(
      "UPDATE backup_runs SET status = 'failed', last_error = $2, next_attempt_at = NOW() + INTERVAL '15 minutes', updated_at = NOW() WHERE date_key = $1",
      [dateKey, message.slice(0, 300)],
    );
    await recordOpsEvent({
      kind: "backup:daily",
      status: "failed",
      details: { dateKey, error: message.slice(0, 300) },
    });
    throw error;
  }
}

import { getPool } from "@/src/db/postgres";
import { recordOpsEvent } from "@/src/ops/monitor";

export interface DatabaseRetentionResult {
  status: "cleaned" | "skipped";
  processedEvents: number;
  reminderDeliveries: number;
  backupRuns: number;
  reason?: "database_not_configured";
}

/**
 * Prune only operational/idempotency metadata. User messages, memories, assets,
 * reminders and pending media are intentionally outside this retention policy.
 */
export async function runDatabaseRetentionCleanup(databaseUrl: string): Promise<DatabaseRetentionResult> {
  if (!databaseUrl.trim()) {
    return {
      status: "skipped",
      processedEvents: 0,
      reminderDeliveries: 0,
      backupRuns: 0,
      reason: "database_not_configured",
    };
  }

  const pool = getPool(databaseUrl);
  const client = await pool.connect();
  let processedEvents = 0;
  let reminderDeliveries = 0;
  let backupRuns = 0;

  try {
    await client.query("BEGIN");
    const events = await client.query(
      "DELETE FROM processed_events WHERE created_at < NOW() - INTERVAL '7 days' RETURNING event_key",
    );
    processedEvents = events.rowCount ?? 0;

    const deliveries = await client.query(
      "DELETE FROM reminder_deliveries WHERE created_at < NOW() - INTERVAL '90 days' RETURNING delivery_key",
    );
    reminderDeliveries = deliveries.rowCount ?? 0;

    const backups = await client.query(
      "DELETE FROM backup_runs WHERE updated_at < NOW() - INTERVAL '90 days' RETURNING date_key",
    );
    backupRuns = backups.rowCount ?? 0;

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const result: DatabaseRetentionResult = {
    status: "cleaned",
    processedEvents,
    reminderDeliveries,
    backupRuns,
  };
  await recordOpsEvent({
    kind: "db:retention",
    status: "ok",
    details: result,
  });
  return result;
}

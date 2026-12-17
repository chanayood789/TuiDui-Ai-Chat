import { getPool } from "@/src/db/postgres";

export interface OpsEvent {
  id: number;
  kind: string;
  status: string;
  details: Record<string, unknown>;
  createdAt: string;
}

/** Operational history is deliberately metadata-only: never store user messages, tokens, or secrets. */
export async function recordOpsEvent(input: {
  kind: string;
  status: "ok" | "failed" | "degraded";
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const pool = getPool(process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "");
    await pool.query(
      "INSERT INTO ops_events (kind, status, details) VALUES ($1, $2, $3::jsonb)",
      [input.kind.slice(0, 80), input.status, JSON.stringify(input.details ?? {})],
    );
    await pool.query("DELETE FROM ops_events WHERE created_at < NOW() - INTERVAL '30 days'");
  } catch (error) {
    console.warn("ops event write failed", error instanceof Error ? error.message : "unknown error");
  }
}

export async function readOpsEvents(limit = 50): Promise<OpsEvent[]> {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "";
  const pool = getPool(databaseUrl);
  const result = await pool.query(
    "SELECT id, kind, status, details, created_at FROM ops_events ORDER BY created_at DESC LIMIT $1",
    [Math.max(1, Math.min(100, Math.trunc(limit)))],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    kind: String(row.kind),
    status: String(row.status),
    details: row.details && typeof row.details === "object" ? row.details as Record<string, unknown> : {},
    createdAt: new Date(row.created_at as Date | string).toISOString(),
  }));
}

export interface AiProviderOpsSummary {
  provider: string;
  model: string;
  requests: number;
  ok: number;
  failed: number;
  degraded: number;
  avgLatencyMs: number | null;
}

export async function readAiProviderSummary(): Promise<AiProviderOpsSummary[]> {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "";
  const pool = getPool(databaseUrl);
  const result = await pool.query(
    `SELECT details->>'provider' AS provider,
            details->>'model' AS model,
            COUNT(*)::int AS requests,
            COUNT(*) FILTER (WHERE status = 'ok')::int AS ok,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE status = 'degraded')::int AS degraded,
            ROUND(AVG(NULLIF(details->>'latencyMs', '')::numeric))::int AS avg_latency_ms
     FROM ops_events
     WHERE kind = 'ai:request' AND created_at >= NOW() - INTERVAL '24 hours'
     GROUP BY details->>'provider', details->>'model'
     ORDER BY requests DESC
     LIMIT 20`,
  );
  return result.rows.map((row) => ({
    provider: String(row.provider ?? "unknown"),
    model: String(row.model ?? "unknown"),
    requests: Number(row.requests),
    ok: Number(row.ok),
    failed: Number(row.failed),
    degraded: Number(row.degraded),
    avgLatencyMs: row.avg_latency_ms == null ? null : Number(row.avg_latency_ms),
  }));
}

export interface LineApiOpsSummary {
  action: string;
  requests: number;
  ok: number;
  failed: number;
  degraded: number;
  avgLatencyMs: number | null;
}

export async function readLineApiSummary(): Promise<LineApiOpsSummary[]> {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "";
  const pool = getPool(databaseUrl);
  const result = await pool.query(
    `SELECT details->>'action' AS action,
            COUNT(*)::int AS requests,
            COUNT(*) FILTER (WHERE status = 'ok')::int AS ok,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE status = 'degraded')::int AS degraded,
            ROUND(AVG(NULLIF(details->>'latencyMs', '')::numeric))::int AS avg_latency_ms
     FROM ops_events
     WHERE kind = 'line:request' AND created_at >= NOW() - INTERVAL '24 hours'
     GROUP BY details->>'action'
     ORDER BY requests DESC
     LIMIT 20`,
  );
  return result.rows.map((row) => ({
    action: String(row.action ?? "unknown"),
    requests: Number(row.requests),
    ok: Number(row.ok),
    failed: Number(row.failed),
    degraded: Number(row.degraded),
    avgLatencyMs: row.avg_latency_ms == null ? null : Number(row.avg_latency_ms),
  }));
}

export async function readOpsSummary(): Promise<{ lastHour: { ok: number; failed: number; degraded: number }; lastCron: OpsEvent | null }> {
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING || "";
  const pool = getPool(databaseUrl);
  const [counts, latest] = await Promise.all([
    pool.query(
      "SELECT status, COUNT(*)::int AS count FROM ops_events WHERE created_at >= NOW() - INTERVAL '1 hour' GROUP BY status",
    ),
    pool.query(
      "SELECT id, kind, status, details, created_at FROM ops_events WHERE kind LIKE 'cron:%' ORDER BY created_at DESC LIMIT 1",
    ),
  ]);
  const totals = { ok: 0, failed: 0, degraded: 0 };
  for (const row of counts.rows) {
    const status = String(row.status);
    if (status === "ok" || status === "failed" || status === "degraded") {
      totals[status as keyof typeof totals] = Number(row.count);
    }
  }
  const row = latest.rows[0];
  const lastCron = row ? {
    id: Number(row.id),
    kind: String(row.kind),
    status: String(row.status),
    details: row.details && typeof row.details === "object" ? row.details as Record<string, unknown> : {},
    createdAt: new Date(row.created_at as Date | string).toISOString(),
  } : null;
  return { lastHour: totals, lastCron };
}

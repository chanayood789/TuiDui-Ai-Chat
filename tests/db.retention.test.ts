import { afterEach, describe, expect, it, vi } from "vitest";
import { getPool } from "@/src/db/postgres";
import { recordOpsEvent } from "@/src/ops/monitor";
import { runDatabaseRetentionCleanup } from "@/src/ops/retention";

vi.mock("@/src/db/postgres", () => ({ getPool: vi.fn() }));
vi.mock("@/src/ops/monitor", () => ({ recordOpsEvent: vi.fn().mockResolvedValue(undefined) }));

afterEach(() => vi.clearAllMocks());

describe("database retention cleanup", () => {
  it("prunes only expired operational metadata inside one transaction", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rowCount: null }) // BEGIN
      .mockResolvedValueOnce({ rowCount: 7 }) // processed events
      .mockResolvedValueOnce({ rowCount: 3 }) // reminder deliveries
      .mockResolvedValueOnce({ rowCount: 2 }) // backup runs
      .mockResolvedValueOnce({ rowCount: null }); // COMMIT
    const release = vi.fn();
    vi.mocked(getPool).mockReturnValue({
      connect: async () => ({ query, release }),
    } as never);

    const result = await runDatabaseRetentionCleanup("postgres://test");

    expect(result).toEqual({
      status: "cleaned",
      processedEvents: 7,
      reminderDeliveries: 3,
      backupRuns: 2,
    });
    expect(query.mock.calls.map(([sql]) => String(sql))).toEqual([
      "BEGIN",
      expect.stringContaining("processed_events"),
      expect.stringContaining("reminder_deliveries"),
      expect.stringContaining("backup_runs"),
      "COMMIT",
    ]);
    expect(String(query.mock.calls[1]?.[0])).toContain("7 days");
    expect(String(query.mock.calls[2]?.[0])).toContain("90 days");
    expect(String(query.mock.calls[3]?.[0])).toContain("90 days");
    expect(release).toHaveBeenCalledOnce();
    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "db:retention",
      status: "ok",
      details: result,
    });
  });

  it("rolls back the whole cleanup if one retention statement fails", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rowCount: null })
      .mockResolvedValueOnce({ rowCount: 7 })
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValueOnce({ rowCount: null });
    const release = vi.fn();
    vi.mocked(getPool).mockReturnValue({
      connect: async () => ({ query, release }),
    } as never);

    await expect(runDatabaseRetentionCleanup("postgres://test")).rejects.toThrow("database unavailable");
    expect(query.mock.calls.map(([sql]) => String(sql))).toEqual([
      "BEGIN",
      expect.stringContaining("processed_events"),
      expect.stringContaining("reminder_deliveries"),
      "ROLLBACK",
    ]);
    expect(release).toHaveBeenCalledOnce();
    expect(recordOpsEvent).not.toHaveBeenCalled();
  });

  it("skips cleanup when database is not configured", async () => {
    await expect(runDatabaseRetentionCleanup("  ")).resolves.toEqual({
      status: "skipped",
      processedEvents: 0,
      reminderDeliveries: 0,
      backupRuns: 0,
      reason: "database_not_configured",
    });
    expect(getPool).not.toHaveBeenCalled();
  });
});

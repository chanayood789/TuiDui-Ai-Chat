import { describe, expect, it } from "vitest";
import { getCronFreshness } from "@/src/ops/freshness";

describe("Cron freshness watchdog", () => {
  const now = new Date("2026-12-16T15:00:00.000Z");
  it("reports unknown before the first successful execution", () => {
    expect(getCronFreshness(null, now)).toEqual({ status: "unknown", ageSeconds: null, staleAfterSeconds: 180 });
  });
  it("reports healthy for a recent one-minute Cron execution", () => {
    expect(getCronFreshness("2026-12-16T14:58:30.000Z", now)).toEqual({ status: "healthy", ageSeconds: 90, staleAfterSeconds: 180 });
  });
  it("reports stale when Cron has missed its expected heartbeat window", () => {
    expect(getCronFreshness("2026-12-16T14:56:59.000Z", now)).toEqual({ status: "stale", ageSeconds: 181, staleAfterSeconds: 180 });
  });
  it("handles invalid timestamps safely", () => {
    expect(getCronFreshness("not-a-date", now).status).toBe("unknown");
  });
});

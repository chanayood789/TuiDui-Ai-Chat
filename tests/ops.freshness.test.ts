import { describe, expect, it } from "vitest";
import { DEFAULT_CRON_STALE_AFTER_SECONDS, getCronFreshness } from "@/src/ops/freshness";

describe("Cron freshness watchdog", () => {
  const now = new Date("2026-12-16T15:00:00.000Z");

  it("uses a daily Cron interval plus a two-hour grace window", () => {
    expect(DEFAULT_CRON_STALE_AFTER_SECONDS).toBe(26 * 60 * 60);
  });

  it("reports unknown before the first recorded execution", () => {
    expect(getCronFreshness(null, now)).toEqual({
      status: "unknown",
      ageSeconds: null,
      staleAfterSeconds: DEFAULT_CRON_STALE_AFTER_SECONDS,
    });
  });

  it("reports healthy while the daily Cron remains inside its grace window", () => {
    const recent = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    expect(getCronFreshness(recent, now).status).toBe("healthy");
  });

  it("reports stale after the daily Cron misses its grace window", () => {
    const stale = new Date(now.getTime() - (26 * 60 * 60 + 1) * 1000);
    expect(getCronFreshness(stale, now).status).toBe("stale");
  });

  it("handles invalid timestamps safely", () => {
    expect(getCronFreshness("not-a-date", now).status).toBe("unknown");
  });
});

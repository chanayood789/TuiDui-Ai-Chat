import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { SCHEMA_STATEMENTS } from "@/src/db/schema";

describe("health and deployment guards", () => {
  it("returns the tuidui health payload", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, service: "tuidui" });
  });

  it("creates tables idempotently and schedules daily Hobby crons", () => {
    expect(SCHEMA_STATEMENTS.every((statement) => statement.includes("IF NOT EXISTS"))).toBe(true);
    expect(SCHEMA_STATEMENTS.join("\n")).toContain("CREATE TABLE IF NOT EXISTS reminders");
    const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    expect(vercel.crons.map((cron) => cron.path).sort()).toEqual([
      "/api/cron/morning-summary",
      "/api/cron/reminders",
    ]);
    for (const cron of vercel.crons) {
      expect(cron.schedule).toBe("0 1 * * *");
    }
  });
});

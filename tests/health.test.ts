import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { healthBody } from "@/src/config";
import { SCHEMA_STATEMENTS } from "@/src/db/schema";

describe("health and deployment guards", () => {
  it("returns the tuidui health payload", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(healthBody());
  });

  it("names the storage provider and never returns secrets", () => {
    const secret = "super-secret-r2-key";
    expect(
      healthBody({
        R2_ACCOUNT_ID: "abc123def456",
        R2_ACCESS_KEY_ID: "access-key",
        R2_SECRET_ACCESS_KEY: secret,
        R2_BUCKET_NAME: "tuidui",
        BLOB_READ_WRITE_TOKEN: "blob-token-value",
      }),
    ).toEqual({ ok: true, service: "tuidui", storage: "r2" });
    expect(JSON.stringify(healthBody({ R2_SECRET_ACCESS_KEY: secret }))).not.toContain(secret);
    expect(healthBody({ BLOB_READ_WRITE_TOKEN: "blob-token", R2_ACCOUNT_ID: "only-one" }).storage).toBe("vercel-blob");
    expect(healthBody({}).storage).toBe("none");
    expect(healthBody({ R2_ACCOUNT_ID: "  ", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "b" }).storage).toBe(
      "none",
    );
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

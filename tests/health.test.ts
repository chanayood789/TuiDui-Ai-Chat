import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { GET as readyGET } from "@/app/api/health/ready/route";
import { checkDatabaseConnection } from "@/src/db/postgres";
import { SCHEMA_STATEMENTS } from "@/src/db/schema";

vi.mock("@/src/db/postgres", () => ({ checkDatabaseConnection: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("health and deployment guards", () => {
  it("returns live readiness checks for the tuidui service", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://example.invalid/tuidui");
    vi.mocked(checkDatabaseConnection).mockResolvedValue(undefined);
    const response = await GET();
    const payload = await response.json() as { ok: boolean; service: string; checks: { database: { ok: boolean } } };
    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.service).toBe("tuidui");
    expect(payload.checks.database.ok).toBe(true);
    expect(checkDatabaseConnection).toHaveBeenCalledWith("postgres://example.invalid/tuidui");
  });

  it("returns ready only when PostgreSQL responds to a read-only probe", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://example.invalid/tuidui");
    vi.mocked(checkDatabaseConnection).mockResolvedValue(undefined);

    const response = await readyGET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      service: "tuidui",
      checks: { database: "ok" },
    });
    expect(checkDatabaseConnection).toHaveBeenCalledWith("postgres://example.invalid/tuidui");
  });

  it("returns 503 when PostgreSQL is unavailable", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://example.invalid/tuidui");
    vi.mocked(checkDatabaseConnection).mockRejectedValue(new Error("database unavailable"));

    const response = await readyGET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      service: "tuidui",
      checks: { database: "error" },
    });
  });

  it("creates tables idempotently and schedules daily Hobby crons", () => {
    expect(SCHEMA_STATEMENTS.every((statement) => statement.includes("IF NOT EXISTS") || statement.includes("IF EXISTS"))).toBe(true);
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

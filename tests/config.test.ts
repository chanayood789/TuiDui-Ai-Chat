import { describe, expect, it } from "vitest";
import { loadConfig } from "@/src/config";
import { postgresPoolConfig } from "@/src/db/postgres";

describe("database configuration", () => {
  it("prefers DATABASE_URL, then POSTGRES_URL and the other Vercel names", () => {
    expect(loadConfig({ POSTGRES_URL: "postgres://supabase/pool" }).databaseUrl).toBe("postgres://supabase/pool");
    expect(loadConfig({ DATABASE_URL: "postgres://primary", POSTGRES_URL: "postgres://other" }).databaseUrl).toBe(
      "postgres://primary",
    );
    expect(loadConfig({ POSTGRES_PRISMA_URL: "postgres://prisma" }).databaseUrl).toBe("postgres://prisma");
    expect(loadConfig({ POSTGRES_URL_NON_POOLING: "postgres://direct" }).databaseUrl).toBe("postgres://direct");
    expect(loadConfig({ POSTGRES_URL: "  postgres://trimmed  " }).databaseUrl).toBe("postgres://trimmed");
    expect(loadConfig({}).databaseUrl).toBe("");
  });

  it("strips sslmode from non-local URLs so pg accepts the Supabase pooler certificate", () => {
    const remote = postgresPoolConfig(
      "postgresql://user:pass@aws.pooler.supabase.com:6543/postgres?sslmode=require&pgbouncer=true",
    );
    expect(remote.connectionString).not.toContain("sslmode");
    expect(remote.connectionString).toContain("pgbouncer=true");
    expect(remote.ssl).toEqual({ rejectUnauthorized: false });

    const local = postgresPoolConfig("postgres://localhost:5432/tuidui?sslmode=disable");
    expect(local.connectionString).toContain("sslmode=disable");
    expect(local.ssl).toBeUndefined();
  });
});

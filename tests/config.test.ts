import { describe, expect, it } from "vitest";
import { loadConfig, resolveGeminiApiKeys } from "@/src/config";
import { postgresPoolConfig } from "@/src/db/postgres";

describe("output token configuration", () => {
  it("defaults chat length to 1024 and still accepts an explicit lower setting", () => {
    expect(loadConfig({}).aiMaxOutputTokens).toBe(1024);
    expect(loadConfig({ AI_MAX_OUTPUT_TOKENS: "700" }).aiMaxOutputTokens).toBe(700);
    expect(loadConfig({ AI_MAX_OUTPUT_TOKENS: "3000" }).aiMaxOutputTokens).toBe(3000);
    expect(loadConfig({ AI_MAX_OUTPUT_TOKENS: "99999" }).aiMaxOutputTokens).toBe(4096);
    expect(loadConfig({ AI_MAX_OUTPUT_TOKENS: "nope" }).aiMaxOutputTokens).toBe(1024);
  });
});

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

describe("gemini api keys", () => {
  it("keeps a single GEMINI_API_KEY as the only slot", () => {
    const config = loadConfig({ GEMINI_API_KEY: "  primary-key  " });
    expect(config.geminiApiKeys).toEqual(["primary-key"]);
    expect(config.geminiApiKey).toBe("primary-key");
  });

  it("parses commas, newlines, whitespace, and trailing separators", () => {
    const config = loadConfig({
      GEMINI_API_KEYS: "  key-a , key-b, ,\nkey-c\r\n key-d \n",
    });
    expect(config.geminiApiKeys).toEqual(["key-a", "key-b", "key-c", "key-d"]);
    expect(config.geminiApiKey).toBe("key-a");
  });

  it("dedupes across GEMINI_API_KEYS, GEMINI_API_KEY, and numbered slots, preserving order", () => {
    const config = loadConfig({
      GEMINI_API_KEYS: "key-a, key-b, key-a",
      GEMINI_API_KEY: " key-b ",
      GEMINI_API_KEY_2: "key-c",
      GEMINI_API_KEY_3: "   ",
      GEMINI_API_KEY_4: "key-a",
      GEMINI_API_KEY_5: "key-d",
      GEMINI_API_KEY_6: "ignored-key",
    });
    expect(config.geminiApiKeys).toEqual(["key-a", "key-b", "key-c", "key-d"]);
    expect(config.geminiApiKey).toBe("key-a");
    expect(config.geminiApiKeys).not.toContain("ignored-key");
  });

  it("picks up GEMINI_API_KEY2 without an underscore, and keeps the first copy of either spelling", () => {
    expect(loadConfig({ GEMINI_API_KEY: "primary", GEMINI_API_KEY2: " second " }).geminiApiKeys).toEqual([
      "primary",
      "second",
    ]);
    expect(
      loadConfig({
        GEMINI_API_KEY: "primary",
        GEMINI_API_KEY_2: "underscored",
        GEMINI_API_KEY2: "plain",
        GEMINI_API_KEY_3: "same",
        GEMINI_API_KEY3: " same ",
        GEMINI_API_KEY5: "fifth",
        GEMINI_API_KEY6: "ignored",
      }).geminiApiKeys,
    ).toEqual(["primary", "underscored", "plain", "same", "fifth"]);
  });

  it("uses numbered keys when the primary vars are empty", () => {
    const config = loadConfig({
      GEMINI_API_KEYS: " , \n ",
      GEMINI_API_KEY: " ",
      GEMINI_API_KEY_2: "",
      GEMINI_API_KEY_4: "  only-four  ",
    });
    expect(config.geminiApiKeys).toEqual(["only-four"]);
    expect(config.geminiApiKey).toBe("only-four");
    expect(loadConfig({}).geminiApiKeys).toEqual([]);
    expect(loadConfig({}).geminiApiKey).toBe("");
  });

  it("falls back to the legacy string when the key list is missing or blank", () => {
    expect(resolveGeminiApiKeys({ geminiApiKey: " legacy " })).toEqual(["legacy"]);
    expect(resolveGeminiApiKeys({ geminiApiKey: "legacy", geminiApiKeys: [] })).toEqual(["legacy"]);
    expect(resolveGeminiApiKeys({ geminiApiKey: "legacy", geminiApiKeys: ["  ", ""] })).toEqual(["legacy"]);
    expect(resolveGeminiApiKeys({ geminiApiKey: "legacy", geminiApiKeys: ["  second ", "second", "third"] })).toEqual([
      "second",
      "third",
    ]);
  });

  it("loads Cloudflare R2 settings", () => { const c=loadConfig({R2_ACCOUNT_ID:"acct",R2_ACCESS_KEY_ID:"access",R2_SECRET_ACCESS_KEY:"secret",R2_BUCKET_NAME:"tuidui-files"}); expect(c.r2AccountId).toBe("acct"); expect(c.r2BucketName).toBe("tuidui-files"); });
});

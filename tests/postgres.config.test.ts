import { describe, expect, it } from "vitest";
import { postgresPoolConfig, stripSslMode } from "@/src/db/postgres";

describe("PostgreSQL TLS configuration", () => {
  it("keeps the existing remote TLS compatibility default", () => {
    const config = postgresPoolConfig("postgres://user:pass@db.example.com:5432/app?sslmode=require");
    expect(config.connectionString).not.toContain("sslmode");
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });

  it("allows explicit certificate verification when the database provider supports it", () => {
    const config = postgresPoolConfig("postgres://user:pass@db.example.com:5432/app", true);
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
  });

  it("does not enable TLS for local databases", () => {
    const config = postgresPoolConfig("postgres://user:pass@localhost:5432/app");
    expect(config.ssl).toBeUndefined();
  });

  it("removes sslmode without damaging other query parameters", () => {
    expect(stripSslMode("postgres://db.example.com/app?sslmode=require&application_name=tuidui"))
      .toContain("application_name=tuidui");
  });
});

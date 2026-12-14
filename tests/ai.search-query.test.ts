import { describe, expect, it } from "vitest";
import { buildExternalSearchQuery } from "@/src/ai/client";

describe("external search query scope", () => {
  it("does not append football match language to general news summaries", () => {
    const query = buildExternalSearchQuery("สรุปข่าววันนี้", "2026-12-14");
    expect(query).toContain("latest verified information and news");
    expect(query).not.toContain("sports");
    expect(query).not.toContain("first-team");
    expect(query).not.toContain("match result");
  });

  it("keeps a user-specified topic instead of switching it to sports", () => {
    const query = buildExternalSearchQuery("ข่าวเทคโนโลยีล่าสุด", "2026-12-14");
    expect(query).toContain("ข่าวเทคโนโลยีล่าสุด");
    expect(query).toContain("latest verified information and news");
    expect(query).not.toContain("sports");
  });

  it("adds sports-specific context only for sports queries", () => {
    const query = buildExternalSearchQuery("ผลบอลแมนซิตี้ล่าสุด", "2026-12-14");
    expect(query).toContain("latest sports news");
    expect(query).toContain("2026-12-14");
  });
});

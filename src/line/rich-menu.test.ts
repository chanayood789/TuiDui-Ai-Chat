import { describe, expect, it } from "vitest";
import { richMenuAreas, richMenuBody } from "./rich-menu";

describe("Rich Menu direct app navigation", () => {
  it("uses URI actions for every area and never sends chat messages", () => {
    const areas = richMenuAreas("https://example.com", "1234567890-AbCdEf");
    expect(areas).toHaveLength(7);
    expect(areas.every((area) => area.action.type === "uri")).toBe(true);
    expect(areas.map((area) => area.action.type)).not.toContain("message");
  });

  it("opens the LIFF app for each area, including the add-reminder shortcut", () => {
    const areas = richMenuAreas("https://example.com", "1234567890-AbCdEf");
    const urls = areas.map((area) => (area.action.type === "uri" ? area.action.uri : ""));
    expect(urls.every((url) => url.startsWith("https://liff.line.me/1234567890-AbCdEf"))).toBe(true);
    expect(urls[0]).toContain("?add=1");
    expect(urls[3]).toContain("?tab=today");
    expect(urls[4]).toContain("?tab=vault");
    expect(urls[5]).toContain("?tab=settings");
  });

  it("falls back to the public web app URL when LIFF has not been configured", () => {
    const areas = richMenuAreas("https://example.com", "");
    expect(areas.every((area) => area.action.type === "uri")).toBe(true);
    expect(areas[0].action).toMatchObject({ type: "uri", uri: "https://example.com/app?add=1" });
  });

  it("keeps the official rich menu image dimensions and name", () => {
    expect(richMenuBody("https://example.com", "1234567890-AbCdEf")).toMatchObject({
      size: { width: 2500, height: 1686 },
      selected: true,
      name: "ตุ๋ยดุ้ย",
    });
  });
});

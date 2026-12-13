import { describe, expect, it } from "vitest";
import { richMenuAreas, richMenuBody } from "./rich-menu";

describe("Rich Menu direct app navigation", () => {
  it("uses six URI actions matching the replacement artwork", () => {
    const areas = richMenuAreas("https://example.com", "1234567890-AbCdEf");
    expect(areas).toHaveLength(6);
    expect(areas.every((area) => area.action.type === "uri")).toBe(true);
    expect(areas.map((area) => area.bounds)).toEqual([
      { x: 0, y: 0, width: 1385, height: 1035 },
      { x: 1385, y: 0, width: 1115, height: 1035 },
      { x: 0, y: 1035, width: 625, height: 651 },
      { x: 625, y: 1035, width: 625, height: 651 },
      { x: 1250, y: 1035, width: 625, height: 651 },
      { x: 1875, y: 1035, width: 625, height: 651 },
    ]);
    const urls = areas.map((area) => (area.action.type === "uri" ? area.action.uri : ""));
    expect(urls.every((url) => url.startsWith("https://liff.line.me/1234567890-AbCdEf"))).toBe(true);
    expect(urls[1]).toContain("?tab=vault");
    expect(urls[2]).toContain("?tab=today");
    expect(urls[3]).toContain("?tab=vault");
    expect(urls[4]).toContain("?tab=settings");
  });

  it("falls back to the public web app URL when LIFF has not been configured", () => {
    const areas = richMenuAreas("https://example.com", "");
    expect(areas.every((area) => area.action.type === "uri")).toBe(true);
    expect(areas[0]?.action).toMatchObject({ type: "uri", uri: "https://example.com/app" });
  });

  it("keeps the official rich menu image dimensions and name", () => {
    expect(richMenuBody("https://example.com", "1234567890-AbCdEf")).toMatchObject({
      size: { width: 2500, height: 1686 },
      selected: true,
      name: "ตุ๋ยดุ้ย",
    });
  });
});

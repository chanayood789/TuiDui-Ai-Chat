import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verifyMagicToken } from "@/src/auth/magic";
import { handleText } from "@/src/bot/handle";
import { RICH_MENU_AREAS, RICH_MENU_SIZE } from "@/src/line/rich-menu";
import type { LineMessage } from "@/src/line/types";
import { bkkDateTime } from "@/src/time/bangkok";
import { NOW, createTestDeps, plain } from "./helpers";

function appUrls(messages: LineMessage[]): URL[] {
  const found = JSON.stringify(messages).match(/https:\/\/tuidui\.example\/app\?[^"\\]+/g) ?? [];
  return found.map((value) => new URL(value));
}

describe("rich menu triggers", () => {
  it("describes the 2500×1686 areas and their message actions", () => {
    expect(RICH_MENU_SIZE).toEqual({ width: 2500, height: 1686 });
    expect(RICH_MENU_AREAS.map((area) => area.action.text)).toEqual([
      "ตั้งเตือน",
      "ค้นหา",
      "/pro",
      "เปิดหน้าวันนี้",
      "เปิดคลังโน้ต",
      "ตั้งค่า",
      "วิธีใช้",
    ]);
    const corners = RICH_MENU_AREAS.map((area) => [
      area.bounds.x + area.bounds.width,
      area.bounds.y + area.bounds.height,
    ]);
    for (const [x, y] of corners) {
      expect(x).toBeLessThanOrEqual(2500);
      expect(y).toBeLessThanOrEqual(1686);
    }
  });

  it("replies to every rich menu message with a signed app link", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "กินยา",
      nextFireAt: bkkDateTime(2026, 4, 8, 9, 0),
      recurrence: null,
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    await ctx.repo.addMemory("U1", "แพ้กุ้ง");

    const today = await handleText("U1", "เปิดหน้าวันนี้", ctx.deps);
    expect(plain(today)).toContain("กินยา");
    const todayUrl = appUrls(today)[0];
    expect(todayUrl?.pathname).toBe("/app");
    expect(todayUrl?.searchParams.get("tab")).toBeNull();
    expect(verifyMagicToken(todayUrl?.searchParams.get("t") ?? "", "channel-secret", NOW.getTime())?.uid).toBe("U1");

    const vault = await handleText("U1", "เปิดคลังโน้ต", ctx.deps);
    expect(plain(vault)).toContain("ความจำ 1");
    expect(appUrls(vault)[0]?.searchParams.get("tab")).toBe("vault");

    const settings = await handleText("U1", "ตั้งค่า", ctx.deps);
    expect(plain(settings)).toContain("อัตโนมัติ");
    expect(plain(settings)).toContain("ค้นหาเน็ต: เปิด");
    expect(appUrls(settings)[0]?.searchParams.get("tab")).toBe("settings");

    const remind = await handleText("U1", "ตั้งเตือน", ctx.deps);
    expect(plain(remind)).toContain("พรุ่งนี้เช้า");
    expect(remind.some((message) => message.type === "text" && message.quickReply)).toBe(true);
    expect((await ctx.repo.listReminders("U1")).map((item) => item.text)).toEqual(["กินยา"]);

    const search = await handleText("U1", "ค้นหา", ctx.deps);
    expect(plain(search)).toContain("ราคาทอง");
    expect(appUrls(search).length).toBeGreaterThan(0);

    const pro = await handleText("U1", "/pro", ctx.deps);
    expect(plain(pro)).toContain("Gemini 4 Hydrogen");
    expect(appUrls(pro)[0]?.searchParams.get("tab")).toBe("settings");

    const help = await handleText("U1", "วิธีใช้", ctx.deps);
    expect(plain(help)).toContain("/pro");
    expect(plain(help)).toContain("ข่าววันนี้");
    expect(appUrls(help).length).toBeGreaterThan(0);
  });
});

describe("rich menu image", () => {
  it("is a 2500×1686 PNG", () => {
    const png = readFileSync(new URL("../public/rich-menu.png", import.meta.url));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.readUInt32BE(16)).toBe(2500);
    expect(png.readUInt32BE(20)).toBe(1686);
    expect(png.byteLength).toBeGreaterThan(20_000);
  });
});

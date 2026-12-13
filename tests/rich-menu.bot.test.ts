import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/rich-menu/route";
import { verifyMagicToken } from "@/src/auth/magic";
import { handleText } from "@/src/bot/handle";
import { RICH_MENU_SIZE, buildAppUri, provisionRichMenu, richMenuAreas, richMenuImageType } from "@/src/line/rich-menu";
import type { LineMessage } from "@/src/line/types";
import { bkkDateTime } from "@/src/time/bangkok";
import { NOW, createTestDeps, plain } from "./helpers";

const BASE = "https://tuidui-ai-chat.vercel.app";
const LIFF_ID = "1234567890-Abcd";

const BOUNDS = [
  { x: 0, y: 0, width: 1250, height: 1120 },
  { x: 1250, y: 0, width: 1250, height: 560 },
  { x: 1250, y: 560, width: 1250, height: 560 },
  { x: 0, y: 1120, width: 625, height: 566 },
  { x: 625, y: 1120, width: 625, height: 566 },
  { x: 1250, y: 1120, width: 625, height: 566 },
  { x: 1875, y: 1120, width: 625, height: 566 },
];

function appUrls(messages: LineMessage[]): URL[] {
  const found = JSON.stringify(messages).match(/https:\/\/tuidui\.example\/app\?[^"\\]+/g) ?? [];
  return found.map((value) => new URL(value));
}

describe("rich menu triggers", () => {
  it("uses personalized chat links when LIFF is not configured and LIFF links when it is", () => {
    expect(RICH_MENU_SIZE).toEqual({ width: 2500, height: 1686 });
    expect(buildAppUri(`${BASE}/`, "", "?tab=today&add=1")).toBe(`${BASE}/app?tab=today&add=1`);
    expect(buildAppUri(BASE, ` ${LIFF_ID} `, "?tab=vault")).toBe(`https://liff.line.me/${LIFF_ID}?tab=vault`);

    const web = richMenuAreas(BASE, "");
    expect(web.map((area) => area.bounds)).toEqual(BOUNDS);
    expect(web.map((area) => area.action)).toEqual([
      { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" },
      { type: "message", label: "ค้นหาเน็ตเรียลไทม์", text: "ค้นหา" },
      { type: "message", label: "โหมดคิดลึก Gemini 4", text: "/pro" },
      { type: "message", label: "วันนี้", text: "เปิดหน้าวันนี้" },
      { type: "message", label: "โน้ต/ไฟล์", text: "เปิดคลังโน้ต" },
      { type: "message", label: "ตั้งค่า", text: "เปิดตั้งค่า" },
      { type: "uri", label: "วิธีใช้", uri: `${BASE}/` },
    ]);
    expect(JSON.stringify(web)).not.toContain("/app?tab=");
    expect(JSON.stringify(web)).toContain("/pro");
    expect(JSON.stringify(web)).toContain("โหมดคิดลึก");

    const liff = richMenuAreas(BASE, LIFF_ID);
    expect(liff.map((area) => area.bounds)).toEqual(BOUNDS);
    expect(liff.map((area) => area.action)).toEqual([
      { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" },
      { type: "message", label: "ค้นหาเน็ตเรียลไทม์", text: "ค้นหา" },
      { type: "message", label: "โหมดคิดลึก Gemini 4", text: "/pro" },
      { type: "uri", label: "วันนี้", uri: `https://liff.line.me/${LIFF_ID}?tab=today` },
      { type: "uri", label: "โน้ต/ไฟล์", uri: `https://liff.line.me/${LIFF_ID}?tab=vault` },
      { type: "uri", label: "ตั้งค่า", uri: `https://liff.line.me/${LIFF_ID}?tab=settings` },
      { type: "uri", label: "วิธีใช้", uri: `${BASE}/` },
    ]);
    expect(liff.slice(0, 7).map((area) => area.action.type)).toEqual(["message", "message", "message", "uri", "uri", "uri", "uri"]);
    expect(liff.some((area) => area.action.type === "message" && area.action.text === "/pro")).toBe(true);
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

describe("rich menu image type", () => {
  it("detects JPEG magic bytes and treats everything else as PNG", () => {
    expect(richMenuImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(richMenuImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(richMenuImageType(new Uint8Array([0xff, 0xd8]))).toBe("image/png");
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

function lineFetch(bodies: string[]) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (typeof init?.body === "string") bodies.push(init.body);
    if (String(url) === "https://api.line.me/v2/bot/richmenu") {
      return Response.json({ richMenuId: "richmenu-1" });
    }
    if (String(url).endsWith("/richmenu/list")) {
      return Response.json({ richmenus: [] });
    }
    return new Response(null, { status: 200 });
  });
}

describe("rich menu provisioning", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CRON_SECRET;
    delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    delete process.env.APP_BASE_URL;
    delete process.env.NEXT_PUBLIC_LIFF_ID;
    delete process.env.LIFF_ID;
  });

  it("posts six uri areas and no /pro cell", async () => {
    const bodies: string[] = [];
    await provisionRichMenu({
      token: "line-token",
      png: new Uint8Array([1, 2, 3]),
      replace: false,
      baseUrl: BASE,
      liffId: LIFF_ID,
      fetchImpl: lineFetch(bodies) as unknown as typeof fetch,
    });
    const created = JSON.parse(bodies[0] ?? "{}") as { areas: Array<{ action: { type: string; text?: string; uri?: string } }> };
    expect(created.areas).toHaveLength(7);
    expect(created.areas.map((area) => area.action.type)).toEqual(["message", "message", "message", "uri", "uri", "uri", "uri"]);
    expect(created.areas[3]?.action.uri).toBe(`https://liff.line.me/${LIFF_ID}?tab=today`);
    expect(created.areas.some((area) => area.action.text === "/pro")).toBe(true);
  });

  it("uses NEXT_PUBLIC_LIFF_ID when set and the request origin otherwise", async () => {
    process.env.CRON_SECRET = "secret";
    process.env.LINE_CHANNEL_ACCESS_TOKEN = "line-token";
    delete process.env.APP_BASE_URL;
    process.env.NEXT_PUBLIC_LIFF_ID = LIFF_ID;
    const bodies: string[] = [];
    vi.stubGlobal("fetch", lineFetch(bodies));
    const response = await POST(
      new Request(`${BASE}/api/admin/rich-menu`, {
        method: "POST",
        headers: { authorization: "Bearer secret", "content-type": "application/json" },
        body: JSON.stringify({ replace: false }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, richMenuId: "richmenu-1" });
    const created = JSON.parse(bodies[0] ?? "{}") as { areas: Array<{ action: { uri?: string; text?: string } }> };
    expect(created.areas[0]?.action.text).toBe("ตั้งเตือน");
    expect(created.areas[2]?.action.text).toBe("/pro");
    expect(created.areas[3]?.action.uri).toBe(`https://liff.line.me/${LIFF_ID}?tab=today`);
    expect(created.areas[6]?.action.uri).toBe(`${BASE}/`);
    expect(created.areas[1]?.action.text).toBe("ค้นหา");

    bodies.length = 0;
    delete process.env.NEXT_PUBLIC_LIFF_ID;
    process.env.APP_BASE_URL = `${BASE}/`;
    const again = await POST(
      new Request("https://preview.example/api/admin/rich-menu", {
        method: "POST",
        headers: { authorization: "Bearer secret" },
      }),
    );
    expect(again.status).toBe(200);
    const fallback = JSON.parse(bodies[0] ?? "{}") as { areas: Array<{ action: { type: string; uri?: string; text?: string } }> };
    expect(fallback.areas[0]?.action).toEqual({ type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" });
    expect(fallback.areas[2]?.action).toEqual({ type: "message", label: "โหมดคิดลึก Gemini 4", text: "/pro" });
    expect(fallback.areas[3]?.action).toEqual({ type: "message", label: "วันนี้", text: "เปิดหน้าวันนี้" });
    expect(fallback.areas[4]?.action).toEqual({ type: "message", label: "โน้ต/ไฟล์", text: "เปิดคลังโน้ต" });
    expect(fallback.areas[5]?.action).toEqual({ type: "message", label: "ตั้งค่า", text: "เปิดตั้งค่า" });
    expect(fallback.areas[6]?.action.uri).toBe(`${BASE}/`);
  });

  it("uploads a raw JPEG and replaces the previous menu", async () => {
    process.env.CRON_SECRET = "secret";
    process.env.LINE_CHANNEL_ACCESS_TOKEN = "line-token";
    process.env.APP_BASE_URL = BASE;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const uploads: Array<{ contentType: string | null; blobType: string | null }> = [];
    let listed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (String(url).includes("api-data.line.me")) {
          uploads.push({
            contentType: headers.get("content-type"),
            blobType: init?.body instanceof Blob ? init.body.type : null,
          });
        }
        if (String(url).endsWith("/richmenu/list")) {
          listed = true;
          return Response.json({ richmenus: [] });
        }
        if (String(url) === "https://api.line.me/v2/bot/richmenu") {
          return Response.json({ richMenuId: "richmenu-jpeg" });
        }
        return new Response(null, { status: 200 });
      }),
    );

    const response = await POST(
      new Request(`${BASE}/api/admin/rich-menu?replace=true`, {
        method: "POST",
        headers: { authorization: "Bearer secret", "content-type": "image/jpeg" },
        body: jpeg,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, richMenuId: "richmenu-jpeg" });
    expect(uploads).toEqual([{ contentType: "image/jpeg", blobType: "image/jpeg" }]);
    expect(listed).toBe(true);
  });
});

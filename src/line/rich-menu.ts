export const RICH_MENU_SIZE = { width: 2500, height: 1686 } as const;

export type RichMenuAction =
  | { type: "uri"; label: string; uri: string }
  | { type: "message"; label: string; text: string };

export interface RichMenuArea {
  bounds: { x: number; y: number; width: number; height: number };
  action: RichMenuAction;
}

/** LIFF link when an id is set, otherwise the public `/app` URL. */
export function buildAppUri(baseUrl: string, liffId: string, query: string): string {
  const id = liffId.trim();
  if (id) return `https://liff.line.me/${id}${query}`;
  const base = baseUrl.trim().replace(/\/$/, "");
  return `${base}/app${query}`;
}

export function richMenuImageType(bytes: Uint8Array): "image/jpeg" | "image/png" {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return "image/png";
}

export function richMenuAreas(baseUrl: string, liffId = ""): RichMenuArea[] {
  const base = baseUrl.trim().replace(/\/$/, "");
  const appAction = (label: string, tab: "today" | "vault" | "settings"): RichMenuAction =>
    liffId.trim()
      ? { type: "uri", label, uri: buildAppUri(base, liffId, `?tab=${tab}`) }
      : {
          type: "message",
          label,
          text: tab === "today" ? "เปิดหน้าวันนี้" : tab === "vault" ? "เปิดคลังโน้ต" : "เปิดตั้งค่า",
        };
  return [
    { bounds: { x: 0, y: 0, width: 1250, height: 1120 }, action: { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" } },
    { bounds: { x: 1250, y: 0, width: 1250, height: 560 }, action: { type: "message", label: "ค้นหาเน็ตเรียลไทม์", text: "ค้นหา" } },
    { bounds: { x: 1250, y: 560, width: 1250, height: 560 }, action: { type: "message", label: "โหมดคิดลึก Gemini 4", text: "/pro" } },
    { bounds: { x: 0, y: 1120, width: 625, height: 566 }, action: appAction("วันนี้", "today") },
    { bounds: { x: 625, y: 1120, width: 625, height: 566 }, action: appAction("โน้ต/ไฟล์", "vault") },
    { bounds: { x: 1250, y: 1120, width: 625, height: 566 }, action: appAction("ตั้งค่า", "settings") },
    { bounds: { x: 1875, y: 1120, width: 625, height: 566 }, action: { type: "uri", label: "วิธีใช้", uri: `${base}/` } },
  ];
}

export function richMenuBody(baseUrl: string, liffId = ""): Record<string, unknown> {
  return {
    size: RICH_MENU_SIZE,
    selected: true,
    name: "ตุ๋ยดุ้ย",
    chatBarText: "เมนูตุ๋ยดุ้ย",
    areas: richMenuAreas(baseUrl, liffId),
  };
}

interface LineRichMenu {
  richMenuId?: string;
  name?: string;
}

export async function provisionRichMenu(input: {
  token: string;
  png: Uint8Array;
  replace: boolean;
  baseUrl: string;
  liffId?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ richMenuId: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const auth = { Authorization: `Bearer ${input.token}` };
  const created = await fetchImpl("https://api.line.me/v2/bot/richmenu", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(richMenuBody(input.baseUrl, input.liffId ?? "")),
  });
  if (!created.ok) {
    throw new Error(`create rich menu failed: ${created.status}`);
  }
  const payload = (await created.json()) as { richMenuId?: string };
  const richMenuId = payload.richMenuId;
  if (!richMenuId) throw new Error("LINE did not return a rich menu id");

  const image = new Uint8Array(input.png.byteLength);
  image.set(input.png);
  const contentType = richMenuImageType(image);
  const upload = await fetchImpl(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: "POST",
    headers: { ...auth, "Content-Type": contentType },
    body: new Blob([image], { type: contentType }),
  });
  if (!upload.ok) {
    throw new Error(`upload rich menu image failed: ${upload.status}`);
  }

  const linked = await fetchImpl(`https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`, {
    method: "POST",
    headers: auth,
  });
  if (!linked.ok) {
    throw new Error(`set default rich menu failed: ${linked.status}`);
  }

  if (input.replace) {
    const list = await fetchImpl("https://api.line.me/v2/bot/richmenu/list", { headers: auth });
    if (list.ok) {
      const menus = (await list.json()) as { richmenus?: LineRichMenu[] };
      for (const menu of menus.richmenus ?? []) {
        const id = menu.richMenuId;
        const name = menu.name ?? "";
        if (!id || id === richMenuId) continue;
        if (!name.includes("ตุ๋ยดุ้ย") && !name.toLowerCase().includes("tuidui")) continue;
        await fetchImpl(`https://api.line.me/v2/bot/richmenu/${id}`, { method: "DELETE", headers: auth });
      }
    }
  }

  return { richMenuId };
}

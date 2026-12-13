export const RICH_MENU_SIZE = { width: 2500, height: 1686 } as const;

export type RichMenuAction =
  | { type: "uri"; label: string; uri: string }
  | { type: "message"; label: string; text: string };

export interface RichMenuArea {
  bounds: { x: number; y: number; width: number; height: number };
  action: RichMenuAction;
}

/** Always open the web app; prefer LIFF so every LINE user gets their own session. */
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
  const app = (query = ""): string => buildAppUri(baseUrl, liffId, query);
  const appAction = (label: string, query: string): RichMenuAction => ({
    type: "uri",
    label,
    uri: app(query),
  });
  return [
    { bounds: { x: 0, y: 0, width: 1250, height: 1120 }, action: appAction("ตั้งเตือน", "?add=1") },
    { bounds: { x: 1250, y: 0, width: 1250, height: 560 }, action: appAction("ค้นหาเน็ตเรียลไทม์", "?tab=vault") },
    { bounds: { x: 1250, y: 560, width: 1250, height: 560 }, action: appAction("โหมดคิดลึก Gemini 4", "?tab=settings") },
    { bounds: { x: 0, y: 1120, width: 625, height: 566 }, action: appAction("วันนี้", "?tab=today") },
    { bounds: { x: 625, y: 1120, width: 625, height: 566 }, action: appAction("โน้ต/ไฟล์", "?tab=vault") },
    { bounds: { x: 1250, y: 1120, width: 625, height: 566 }, action: appAction("ตั้งค่า", "?tab=settings") },
    { bounds: { x: 1875, y: 1120, width: 625, height: 566 }, action: appAction("วิธีใช้", "") },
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

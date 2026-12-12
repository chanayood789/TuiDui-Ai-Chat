export const RICH_MENU_SIZE = { width: 2500, height: 1686 } as const;

export interface RichMenuArea {
  bounds: { x: number; y: number; width: number; height: number };
  action: { type: "message"; text: string };
}

export const RICH_MENU_AREAS: RichMenuArea[] = [
  { bounds: { x: 0, y: 0, width: 1250, height: 1120 }, action: { type: "message", text: "ตั้งเตือน" } },
  { bounds: { x: 1250, y: 0, width: 1250, height: 560 }, action: { type: "message", text: "ค้นหา" } },
  { bounds: { x: 1250, y: 560, width: 1250, height: 560 }, action: { type: "message", text: "/pro" } },
  { bounds: { x: 0, y: 1120, width: 625, height: 566 }, action: { type: "message", text: "เปิดหน้าวันนี้" } },
  { bounds: { x: 625, y: 1120, width: 625, height: 566 }, action: { type: "message", text: "เปิดคลังโน้ต" } },
  { bounds: { x: 1250, y: 1120, width: 625, height: 566 }, action: { type: "message", text: "ตั้งค่า" } },
  { bounds: { x: 1875, y: 1120, width: 625, height: 566 }, action: { type: "message", text: "วิธีใช้" } },
];

export function richMenuBody(): Record<string, unknown> {
  return {
    size: RICH_MENU_SIZE,
    selected: true,
    name: "ตุ๋ยดุ้ย",
    chatBarText: "เมนูตุ๋ยดุ้ย",
    areas: RICH_MENU_AREAS,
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
  fetchImpl?: typeof fetch;
}): Promise<{ richMenuId: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const auth = { Authorization: `Bearer ${input.token}` };
  const created = await fetchImpl("https://api.line.me/v2/bot/richmenu", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(richMenuBody()),
  });
  if (!created.ok) {
    throw new Error(`create rich menu failed: ${created.status}`);
  }
  const payload = (await created.json()) as { richMenuId?: string };
  const richMenuId = payload.richMenuId;
  if (!richMenuId) throw new Error("LINE did not return a rich menu id");

  const png = new Uint8Array(input.png.byteLength);
  png.set(input.png);
  const upload = await fetchImpl(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "image/png" },
    body: new Blob([png], { type: "image/png" }),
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

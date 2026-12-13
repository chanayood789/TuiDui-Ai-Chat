const fs = require("node:fs/promises");

const BASE_URL =
  process.env.APP_BASE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "https://tuidui-ai-chat.vercel.app");

function appAction(label, tab, liffId) {
  if (liffId) return { type: "uri", label, uri: `https://liff.line.me/${liffId}?tab=${tab}` };
  return {
    type: "message",
    label,
    text: tab === "today" ? "เปิดหน้าวันนี้" : tab === "vault" ? "เปิดคลังโน้ต" : "เปิดตั้งค่า",
  };
}

function desiredBody(liffId) {
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: "ตุ๋ยดุ้ย",
    chatBarText: "เมนูตุ๋ยดุ้ย",
    areas: [
      { bounds: { x: 0, y: 0, width: 1250, height: 1120 }, action: { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" } },
      { bounds: { x: 1250, y: 0, width: 1250, height: 560 }, action: { type: "message", label: "ค้นหาเน็ตเรียลไทม์", text: "ค้นหา" } },
      { bounds: { x: 1250, y: 560, width: 1250, height: 560 }, action: { type: "message", label: "โหมดคิดลึก Gemini 4", text: "/pro" } },
      { bounds: { x: 0, y: 1120, width: 625, height: 566 }, action: appAction("วันนี้", "today", liffId) },
      { bounds: { x: 625, y: 1120, width: 625, height: 566 }, action: appAction("โน้ต/ไฟล์", "vault", liffId) },
      { bounds: { x: 1250, y: 1120, width: 625, height: 566 }, action: appAction("ตั้งค่า", "settings", liffId) },
      { bounds: { x: 1875, y: 1120, width: 625, height: 566 }, action: { type: "uri", label: "วิธีใช้", uri: new URL("/", BASE_URL).toString() } },
    ],
  };
}

function normalizeAreas(areas = []) {
  return areas.map(({ bounds, action }) => ({
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    action: action.type === "uri"
      ? { type: action.type, label: action.label, uri: action.uri }
      : { type: action.type, label: action.label, text: action.text },
  }));
}

async function lineRequest(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`LINE API ${response.status}: ${detail.slice(0, 300)}`);
  }
  return response;
}

async function main() {
  if (process.env.VERCEL_ENV !== "production") {
    console.log("LINE rich menu sync skipped (not a production deployment).");
    return;
  }

  const token = (process.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is missing; cannot sync the production rich menu.");

  const liffId = (process.env.NEXT_PUBLIC_LIFF_ID || process.env.LIFF_ID || "").trim();
  const body = desiredBody(liffId);
  const defaultResponse = await fetch("https://api.line.me/v2/bot/user/all/richmenu", {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (defaultResponse.ok) {
    const current = await defaultResponse.json();
    if (current.richMenuId) {
      const detailResponse = await fetch(`https://api.line.me/v2/bot/richmenu/${current.richMenuId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (detailResponse.ok) {
        const detail = await detailResponse.json();
        if (JSON.stringify(normalizeAreas(detail.areas)) === JSON.stringify(normalizeAreas(body.areas))) {
          console.log("LINE rich menu is already up to date.");
          return;
        }
      }
    }
  } else if (defaultResponse.status !== 404) {
    const detail = await defaultResponse.text().catch(() => "");
    throw new Error(`Cannot inspect LINE default rich menu: ${defaultResponse.status} ${detail.slice(0, 300)}`);
  }

  const createdResponse = await lineRequest("https://api.line.me/v2/bot/richmenu", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const created = await createdResponse.json();
  if (!created.richMenuId) throw new Error("LINE did not return a rich menu id.");

  try {
    const image = await fs.readFile("public/rich-menu.png");
    const contentType = image[0] === 0x89 && image[1] === 0x50 ? "image/png" : "image/jpeg";
    await lineRequest(`https://api-data.line.me/v2/bot/richmenu/${created.richMenuId}/content`, token, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: image,
    });
    await lineRequest(`https://api.line.me/v2/bot/user/all/richmenu/${created.richMenuId}`, token, {
      method: "POST",
    });
  } catch (error) {
    await fetch(`https://api.line.me/v2/bot/richmenu/${created.richMenuId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
    throw error;
  }

  const listResponse = await lineRequest("https://api.line.me/v2/bot/richmenu/list", token);
  const menus = await listResponse.json();
  for (const menu of menus.richmenus || []) {
    if (!menu.richMenuId || menu.richMenuId === created.richMenuId) continue;
    const name = menu.name || "";
    if (!name.includes("ตุ๋ยดุ้ย") && !name.toLowerCase().includes("tuidui")) continue;
    await fetch(`https://api.line.me/v2/bot/richmenu/${menu.richMenuId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  console.log(`LINE rich menu updated successfully (LIFF ${liffId ? "enabled" : "not configured; using signed chat links"}).`);
}

main().catch((error) => {
  console.error("LINE rich menu sync failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

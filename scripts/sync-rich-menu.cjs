const fs = require("node:fs/promises");

const BASE_URL =
  process.env.APP_BASE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "https://tuidui-ai-chat.vercel.app");

function appUri(query, liffId) {
  const id = (liffId || "").trim();
  // The LIFF Endpoint URL is configured as /app in LINE Developers.
  // Keep the LIFF URL path empty and append only the tab query, so /app is not duplicated.
  if (id) return `https://liff.line.me/${id}/${query}`;
  return new URL(`/app${query}`, BASE_URL).toString();
}

function appAction(label, query, liffId) {
  return { type: "uri", label, uri: appUri(query, liffId) };
}

function messageAction(label, text) {
  return { type: "message", label, text };
}

function desiredBody(liffId) {
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: "ตุ๋ยดุ้ย",
    chatBarText: "เมนูตุ๋ยดุ้ย",
    areas: [
      { bounds: { x: 0, y: 0, width: 1385, height: 1035 }, action: appAction("ตุ๋ยดุ้ยช่วยได้", "", liffId) },
      { bounds: { x: 1385, y: 0, width: 1115, height: 1035 }, action: messageAction("ค้นหาเน็ตเรียลไทม์", "ค้นหา") },
      { bounds: { x: 0, y: 1035, width: 625, height: 651 }, action: appAction("วันนี้", "?tab=today", liffId) },
      { bounds: { x: 625, y: 1035, width: 625, height: 651 }, action: appAction("โน้ต/ไฟล์", "?tab=vault", liffId) },
      { bounds: { x: 1250, y: 1035, width: 625, height: 651 }, action: appAction("ตั้งค่า", "?tab=settings", liffId) },
      { bounds: { x: 1875, y: 1035, width: 625, height: 651 }, action: messageAction("วิธีใช้", "วิธีใช้") },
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
  const image = await fs.readFile("public/rich-menu.png");
  if (image.byteLength > 1_000_000) throw new Error("public/rich-menu.png exceeds LINE's 1 MB image limit.");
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
          const currentImageResponse = await fetch(
            `https://api-data.line.me/v2/bot/richmenu/${current.richMenuId}/content`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (currentImageResponse.ok) {
            const currentImage = Buffer.from(await currentImageResponse.arrayBuffer());
            if (Buffer.compare(currentImage, image) === 0) {
              console.log("LINE rich menu and artwork are already up to date.");
              return;
            }
          }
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
    await lineRequest(`https://api-data.line.me/v2/bot/richmenu/${created.richMenuId}/content`, token, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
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

  console.log(`LINE rich menu updated successfully (LIFF ${liffId ? "enabled" : "not configured; direct app URLs used"}).`);
}

main().catch((error) => {
  console.error("LINE rich menu sync failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

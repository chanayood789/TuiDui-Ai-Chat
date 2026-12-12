import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "@/src/config";
import { isAuthorizedCron } from "@/src/cron/auth";
import { provisionRichMenu } from "@/src/line/rich-menu";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const config = loadConfig();
  const allowed = isAuthorizedCron({
    authorization: request.headers.get("authorization"),
    cronSecretHeader: request.headers.get("x-cron-secret"),
    cronSecret: config.cronSecret,
  });
  if (!allowed) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!config.lineChannelAccessToken) {
    return Response.json({ ok: false, error: "LINE token is not set" }, { status: 500 });
  }

  let replace = false;
  const raw = await request.text();
  if (raw.trim()) {
    try {
      const body = JSON.parse(raw) as { replace?: boolean };
      replace = Boolean(body.replace);
    } catch {
      return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
  }

  try {
    const png = await readFile(path.join(process.cwd(), "public", "rich-menu.png"));
    const baseUrl = config.appBaseUrl || new URL(request.url).origin;
    const result = await provisionRichMenu({
      token: config.lineChannelAccessToken,
      png,
      replace,
      baseUrl,
      liffId: config.liffId,
    });
    return Response.json({ ok: true, richMenuId: result.richMenuId });
  } catch (error) {
    console.error("rich menu setup failed", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "rich_menu_failed" }, { status: 502 });
  }
}

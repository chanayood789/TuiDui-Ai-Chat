import { loadConfig } from "@/src/config";
import { getBotDeps } from "@/src/http/deps";
import { openSession } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let body: { token?: string; idToken?: string };
  try {
    body = (await request.json()) as { token?: string; idToken?: string };
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  let deps;
  try {
    deps = getBotDeps();
  } catch (error) {
    console.error("app session unavailable", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "ยังเชื่อมฐานข้อมูลไม่ได้" }, { status: 500 });
  }
  const config = deps.config ?? loadConfig();
  const result = await openSession({
    repo: deps.repo,
    config,
    now: deps.now(),
    token: typeof body.token === "string" ? body.token : undefined,
    idToken: typeof body.idToken === "string" ? body.idToken : undefined,
  });
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: result.status });
  return Response.json({ ok: true, token: result.token, user: result.user });
}

import { createMonitorSession, monitorCookie, verifyMonitorPassword } from "@/src/http/monitor-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let body: { password?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "invalid_request" }, { status: 400 });
  }
  if (!verifyMonitorPassword(body.password)) {
    return Response.json({ ok: false, error: "invalid_credentials" }, { status: 401 });
  }
  return Response.json({ ok: true }, { headers: { "Set-Cookie": monitorCookie(createMonitorSession()), "Cache-Control": "no-store" } });
}

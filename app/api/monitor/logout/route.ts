import { clearMonitorCookie } from "@/src/http/monitor-auth";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  return Response.json({ ok: true }, { headers: { "Set-Cookie": clearMonitorCookie(), "Cache-Control": "no-store" } });
}

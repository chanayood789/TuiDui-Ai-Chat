import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { actOnReminder } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const { id } = await context.params;
  let body: { action?: string };
  try {
    body = (await request.json()) as { action?: string };
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const result = await actOnReminder(guard.deps.repo, guard.userId, id, body.action ?? "", guard.deps.now());
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: 400 });
  return Response.json({ ok: true });
}

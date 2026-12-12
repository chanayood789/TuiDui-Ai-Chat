import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { createAppReminder } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  let body: { text?: string; date?: string; time?: string; repeat?: string; urgent?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const result = await createAppReminder(guard.deps.repo, guard.userId, body, guard.deps.now());
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: 400 });
  return Response.json({ ok: true, id: result.reminder.id });
}

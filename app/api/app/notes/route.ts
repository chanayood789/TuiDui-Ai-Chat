import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { createNote } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  let body: { content?: string };
  try {
    body = (await request.json()) as { content?: string };
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const result = await createNote(guard.deps.repo, guard.userId, body.content ?? "");
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: 400 });
  return Response.json({ ok: true, id: result.id });
}

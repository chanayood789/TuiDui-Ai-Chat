import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { removeVaultItem } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const { id } = await context.params;
  const kind = new URL(request.url).searchParams.get("kind") ?? "asset";
  const result = await removeVaultItem(guard.deps.repo, guard.userId, id, kind, guard.deps.files);
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: 404 });
  return Response.json({ ok: true });
}

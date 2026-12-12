import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { loadVault } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const vault = await loadVault(guard.deps.repo, guard.userId);
  return Response.json({ ok: true, ...vault });
}

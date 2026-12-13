import { serveVaultFile } from "@/src/files/vault";
import { guardApp, isGuardResponse } from "@/src/http/app-guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const { id } = await context.params;
  return serveVaultFile({
    repo: guard.deps.repo,
    files: guard.deps.files,
    userId: guard.userId,
    assetId: id,
  });
}

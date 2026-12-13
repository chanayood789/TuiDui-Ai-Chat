import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { receiveVaultUpload } from "@/src/files/vault";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  return receiveVaultUpload(request, {
    repo: guard.deps.repo,
    files: guard.deps.files,
    userId: guard.userId,
  });
}

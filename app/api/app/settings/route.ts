import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { saveSettings, toMiniUser } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const user = await guard.deps.repo.ensureUser(guard.userId, {
    morningSummaryTime: guard.deps.config.morningSummaryDefault,
  });
  return Response.json({ ok: true, user: toMiniUser(user) });
}

export async function PATCH(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  let body: {
    nickname?: string;
    tone?: string;
    aiMode?: string;
    webSearchEnabled?: boolean;
    morningSummaryEnabled?: boolean;
    morningSummaryTime?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const result = await saveSettings(guard.deps.repo, guard.userId, body);
  if ("error" in result) return Response.json({ ok: false, error: result.error }, { status: 400 });
  return Response.json({ ok: true, user: result.user });
}

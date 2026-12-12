import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { loadToday, toMiniUser } from "@/src/mini/service";
import { formatBkkDateKey } from "@/src/time/bangkok";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const requested = new URL(request.url).searchParams.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : formatBkkDateKey(guard.deps.now());
  const user = await guard.deps.repo.ensureUser(guard.userId, {
    morningSummaryTime: guard.deps.config.morningSummaryDefault,
  });
  const today = await loadToday(guard.deps.repo, guard.userId, date);
  return Response.json({ ok: true, user: toMiniUser(user), ...today });
}

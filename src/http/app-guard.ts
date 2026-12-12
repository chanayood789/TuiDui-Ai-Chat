import type { BotDeps } from "@/src/bot/types";
import { userIdFromRequest } from "@/src/mini/service";
import { getBotDeps } from "@/src/http/deps";

export async function guardApp(request: Request): Promise<{ deps: BotDeps; userId: string } | Response> {
  let deps: BotDeps;
  try {
    deps = getBotDeps();
  } catch (error) {
    console.error("app deps unavailable", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "ยังเชื่อมฐานข้อมูลไม่ได้" }, { status: 500 });
  }
  const userId = userIdFromRequest(request, deps.config, deps.now());
  if (!userId) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  return { deps, userId };
}

export function isGuardResponse(value: { deps: BotDeps; userId: string } | Response): value is Response {
  return value instanceof Response;
}

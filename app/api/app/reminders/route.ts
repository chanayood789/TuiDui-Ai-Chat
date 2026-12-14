import { guardApp, isGuardResponse } from "@/src/http/app-guard";
import { createAppReminder } from "@/src/mini/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const guard = await guardApp(request);
  if (isGuardResponse(guard)) return guard;
  const reminders = await guard.deps.repo.listReminders(guard.userId);
  return Response.json({
    ok: true,
    reminders: reminders.map((reminder) => ({
      id: reminder.id,
      text: reminder.text,
      nextFireAt: reminder.nextFireAt?.toISOString() ?? null,
      recurrence: reminder.recurrence,
      urgent: reminder.urgent,
      action: reminder.action ?? null,
      actionAttempts: reminder.actionAttempts ?? 0,
      status: reminder.status,
    })),
  });
}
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

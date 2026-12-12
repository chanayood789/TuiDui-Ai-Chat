import { getBotDeps } from "@/src/http/deps";
import { handleCronRequest } from "@/src/http/cron";

export const dynamic = "force-dynamic";

async function run(request: Request): Promise<Response> {
  let deps;
  try {
    deps = getBotDeps();
  } catch (error) {
    console.error("cron deps", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "server_not_configured" }, { status: 500 });
  }
  const result = await handleCronRequest({
    authorization: request.headers.get("authorization"),
    cronSecretHeader: request.headers.get("x-cron-secret"),
    kind: "reminders",
    deps,
  });
  return Response.json(result.body, { status: result.status });
}

export function GET(request: Request): Promise<Response> {
  return run(request);
}

export function POST(request: Request): Promise<Response> {
  return run(request);
}

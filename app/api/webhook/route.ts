import { getBotDeps } from "@/src/http/deps";
import { handleWebhookRequest } from "@/src/http/webhook";
import { loadConfig } from "@/src/config";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get("x-line-signature");
  let deps;
  try {
    deps = getBotDeps();
  } catch (error) {
    console.error("webhook deps", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "server_not_configured" }, { status: 500 });
  }
  const result = await handleWebhookRequest({
    rawBody,
    signature,
    channelSecret: loadConfig().lineChannelSecret,
    deps,
  });
  return Response.json(result.body, { status: result.status });
}

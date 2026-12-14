import { loadConfig } from "@/src/config";
import { checkDatabaseConnection } from "@/src/db/postgres";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const { databaseUrl } = loadConfig();
  if (!databaseUrl) {
    return Response.json(
      { ok: false, service: "tuidui", checks: { database: "missing_config" } },
      { status: 503 },
    );
  }

  try {
    await checkDatabaseConnection(databaseUrl);
    return Response.json({ ok: true, service: "tuidui", checks: { database: "ok" } });
  } catch (error) {
    console.error("readiness database check failed", error instanceof Error ? error.message : error);
    return Response.json(
      { ok: false, service: "tuidui", checks: { database: "error" } },
      { status: 503 },
    );
  }
}

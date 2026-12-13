import { healthBody } from "@/src/config";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(healthBody());
}

import { signMagicToken } from "@/src/auth/magic";
import type { BotDeps } from "@/src/bot/types";
import { magicLinkSecret } from "@/src/config";
import { linkCard } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";

export type AppTab = "today" | "vault" | "settings";

export function signedAppUrl(deps: Pick<BotDeps, "config" | "now">, userId: string, tab: AppTab = "today"): string | null {
  const secret = magicLinkSecret(deps.config);
  if (!secret || !deps.config.appBaseUrl) return null;
  const token = signMagicToken(userId, secret, deps.now().getTime());
  const url = new URL("/app", `${deps.config.appBaseUrl}/`);
  if (tab !== "today") url.searchParams.set("tab", tab);
  url.searchParams.set("t", token);
  return url.toString();
}

export function appLinkCard(
  deps: Pick<BotDeps, "config" | "now">,
  userId: string,
  input: { tab?: AppTab; altText: string; title: string; body: string; label: string },
): LineMessage | null {
  const url = signedAppUrl(deps, userId, input.tab ?? "today");
  if (!url) return null;
  return linkCard({ altText: input.altText, title: input.title, body: input.body, label: input.label, url });
}

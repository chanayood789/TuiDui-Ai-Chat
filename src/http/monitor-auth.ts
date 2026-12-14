import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "tuidui_monitor_session";
const SESSION_SECONDS = 12 * 60 * 60;

function secret(): string {
  return (process.env.MONITORING_PASSWORD ?? "").trim();
}

function signature(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function createMonitorSession(): string {
  const key = secret();
  if (key.length < 32) throw new Error("monitoring_auth_not_configured");
  const payload = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return payload + "." + signature(payload, key);
}

export function isMonitorSessionValid(request: Request): boolean {
  const key = secret();
  if (key.length < 32) return false;
  const cookie = request.headers.get("cookie") ?? "";
  const raw = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(COOKIE_NAME + "="))?.slice(COOKIE_NAME.length + 1);
  if (!raw) return false;
  const [expires, supplied, extra] = raw.split(".");
  if (!expires || !supplied || extra || !/^\d+$/.test(expires) || Number(expires) <= Math.floor(Date.now() / 1000)) return false;
  const expected = signature(expires, key);
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function monitorCookie(value: string): string {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

export function clearMonitorCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function verifyMonitorPassword(value: unknown): boolean {
  const key = secret();
  if (key.length < 32 || typeof value !== "string") return false;
  const a = Buffer.from(value);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

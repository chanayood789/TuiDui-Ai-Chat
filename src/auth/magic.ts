import { createHmac, timingSafeEqual } from "node:crypto";

export const MAGIC_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface MagicPayload {
  uid: string;
  exp: number;
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signMagicToken(uid: string, secret: string, nowMs: number, ttlMs = MAGIC_LINK_TTL_MS): string {
  const payload: MagicPayload = { uid, exp: nowMs + ttlMs };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function verifyMagicToken(token: string, secret: string, nowMs: number): { uid: string } | null {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = sign(body, secret);
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<MagicPayload>;
    if (typeof json.uid !== "string" || !json.uid.trim()) return null;
    if (typeof json.exp !== "number" || !Number.isFinite(json.exp) || json.exp < nowMs) return null;
    return { uid: json.uid };
  } catch {
    return null;
  }
}

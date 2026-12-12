import { timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(right, Buffer.alloc(right.length));
    return false;
  }
  return timingSafeEqual(left, right);
}

export function isAuthorizedCron(input: {
  authorization: string | null;
  cronSecretHeader: string | null;
  cronSecret: string;
}): boolean {
  if (!input.cronSecret) return false;
  const authorization = input.authorization?.trim() ?? "";
  if (/^bearer\s+/i.test(authorization)) {
    const token = authorization.replace(/^bearer\s+/i, "").trim();
    if (token && safeEqual(token, input.cronSecret)) return true;
  }
  if (input.cronSecretHeader && safeEqual(input.cronSecretHeader.trim(), input.cronSecret)) return true;
  return false;
}

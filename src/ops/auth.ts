import { timingSafeEqual } from "node:crypto";

export function isAuthorizedMonitoring(authorization: string | null, password: string): boolean {
  if (!password) return false;
  const token = /^bearer\s+(\S+)$/i.exec(authorization?.trim() ?? "")?.[1];
  if (!token) return false;
  const left = Buffer.from(token);
  const right = Buffer.from(password);
  if (left.length !== right.length) {
    timingSafeEqual(right, Buffer.alloc(right.length));
    return false;
  }
  return timingSafeEqual(left, right);
}

export interface StoredRef {
  url?: string | null;
  pathname?: string | null;
}

export function sanitizeUserId(userId: string): string {
  const cleaned = userId.replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 64);
  return cleaned || "user";
}

/** Keep letters (including Thai), numbers, dot, underscore, and hyphen. Drop paths. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .replace(/\.\.+/g, ".")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);
  return cleaned || "file";
}

export function buildObjectKey(userId: string, filename: string, now: Date, uuid: string): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const id = uuid.replace(/[^A-Za-z0-9-]/g, "") || "file";
  return `users/${sanitizeUserId(userId)}/${year}/${month}/${id}-${sanitizeFilename(filename)}`;
}

export function isSafeObjectKey(key: string): boolean {
  if (!key || key.length > 512) return false;
  if (key.startsWith("/") || key.includes("\\") || key.includes("..")) return false;
  return key.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

export function objectKeyBelongsToUser(key: string, userId: string): boolean {
  return isSafeObjectKey(key) && key.startsWith(`users/${sanitizeUserId(userId)}/`);
}

export function objectKeyFromRef(ref: StoredRef): string | null {
  if (ref.url?.startsWith("r2://")) {
    const key = ref.url.slice("r2://".length);
    return isSafeObjectKey(key) ? key : null;
  }
  // New Vercel Blob uploads share the users/ prefix. Those stay blob objects.
  if (ref.url && isVercelBlobUrl(ref.url)) return null;
  if (ref.pathname?.startsWith("users/") && isSafeObjectKey(ref.pathname)) return ref.pathname;
  if (ref.url && /^https?:\/\//i.test(ref.url)) {
    try {
      const path = decodeURIComponent(new URL(ref.url).pathname).replace(/^\/+/, "");
      if (path.startsWith("users/") && isSafeObjectKey(path)) return path;
    } catch {
      return null;
    }
  }
  return null;
}

export function joinPublicUrl(base: string, key: string): string {
  const trimmed = base.replace(/\/+$/, "");
  const path = key.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  return `${trimmed}/${path}`;
}

export function publicFileLink(url: string | null, indent = ""): string {
  if (!url || !/^https?:\/\//i.test(url)) return "";
  return `\n${indent}${url}`;
}

export function savedFileSuffix(url: string | null): string {
  const link = publicFileLink(url);
  if (link) return link;
  if (url?.startsWith("r2://")) return "\nเปิดดูไฟล์ได้ในแอปค่ะ";
  return "";
}

export function contentDispositionInline(filename: string): string {
  const safe = sanitizeFilename(filename);
  const ascii = safe.replace(/[^\x20-\x7E]/g, "_") || "file";
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

export function isVercelBlobUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "blob.vercel-storage.com" || host.endsWith(".blob.vercel-storage.com");
  } catch {
    return false;
  }
}

/** Public file URLs we are willing to redirect to. Never an arbitrary host. */
export function isTrustedFileUrl(url: string, publicBaseUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return false;
  if (isVercelBlobUrl(url)) return true;
  if (!publicBaseUrl) return false;
  let base: URL;
  try {
    base = new URL(publicBaseUrl);
  } catch {
    return false;
  }
  if (parsed.origin !== base.origin) return false;
  const basePath = base.pathname.replace(/\/$/, "");
  if (!basePath) return parsed.pathname.startsWith("/users/");
  return parsed.pathname.startsWith(`${basePath}/`);
}

/** Older Vercel Blob objects used `tuidui/<userId>/...` pathnames. */
export function legacyBlobOwnedBy(ref: StoredRef, userId: string): boolean {
  const ids = new Set<string>([sanitizeUserId(userId)]);
  if (/^[A-Za-z0-9_-]+$/.test(userId)) ids.add(userId);
  const paths: string[] = [];
  if (ref.pathname) paths.push(ref.pathname);
  if (ref.url && /^https?:\/\//i.test(ref.url)) {
    try {
      paths.push(decodeURIComponent(new URL(ref.url).pathname));
    } catch {
      // A bad URL does not erase a pathname we already trust.
    }
  }
  for (const path of paths) {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    for (const id of ids) {
      if (normalized.includes(`/tuidui/${id}/`)) return true;
    }
  }
  return false;
}

export interface Env {
  AI: {
    run(
      model: string,
      input: { multipart: { body: ReadableStream<Uint8Array> | null; contentType: string } },
    ): Promise<{ image?: string }>;
  };
  IMAGE_WORKER_SECRET: string;
}

const MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const ENDPOINT_PATH = "/v1/image";
const MAX_REQUEST_BYTES = 3_000_000;
const MAX_REFERENCE_BYTES = 2_000_000;
const MAX_REFERENCE_DIMENSION = 511; // FLUX.2 Klein 4B requires every reference image < 512x512
const MAX_PROMPT_LENGTH = 1_800;
const CLOCK_SKEW_MS = 30_000;
const NONCE_TTL_MS = CLOCK_SKEW_MS * 2;
const MAX_TRACKED_NONCES = 2_000;

type SupportedImageMimeType = "image/png" | "image/jpeg" | "image/webp";

/**
 * Per-isolate replay guard (zero-cost, no paid Durable Objects / KV).
 * Also attempts Cloudflare's Cache API (caches.default) when available on a custom domain.
 * Remaining gap: on *.workers.dev without Durable Objects/KV, a captured request replayed
 * to a DIFFERENT cold isolate within the 30s clock window could slip through; app-side DB
 * daily caps and Workers Free hard limits still bound quota exposure.
 */
const seenNonces = new Map<string, number>();

export function resetReplayGuardForTests(): void {
  seenNonces.clear();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function fromHex(value: string): Uint8Array | null {
  if (!/^[a-f0-9]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

interface ParsedAuthHeaders {
  timestamp: string;
  nonce: string;
  signature: Uint8Array;
}

function parseAuthHeaders(request: Request, nowMs: number): ParsedAuthHeaders | null {
  const timestamp = request.headers.get("x-tuidui-timestamp") ?? "";
  const nonce = (request.headers.get("x-tuidui-nonce") ?? "").toLowerCase();
  const signature = fromHex(request.headers.get("x-tuidui-signature") ?? "");
  const time = Number(timestamp);
  if (
    !/^\d{13}$/.test(timestamp) ||
    !Number.isSafeInteger(time) ||
    Math.abs(nowMs - time) > CLOCK_SKEW_MS ||
    !/^[a-f0-9]{16,64}$/.test(nonce) ||
    !signature
  ) {
    return null;
  }
  return { timestamp, nonce, signature };
}

async function verifySignature(
  auth: ParsedAuthHeaders,
  rawBody: string,
  secret: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signatureBuffer = auth.signature.buffer.slice(
    auth.signature.byteOffset,
    auth.signature.byteOffset + auth.signature.byteLength,
  ) as ArrayBuffer;
  const payload = auth.timestamp + "." + auth.nonce + ".POST." + ENDPOINT_PATH + "." + rawBody;
  return crypto.subtle.verify("HMAC", key, signatureBuffer, new TextEncoder().encode(payload));
}

function pruneExpiredNonces(nowMs: number): void {
  for (const [key, expiresAt] of seenNonces) {
    if (expiresAt <= nowMs) seenNonces.delete(key);
  }
  while (seenNonces.size >= MAX_TRACKED_NONCES) {
    const oldest = seenNonces.keys().next().value;
    if (!oldest) break;
    seenNonces.delete(oldest);
  }
}

async function checkAndRecordNonce(nonce: string, nowMs: number): Promise<boolean> {
  pruneExpiredNonces(nowMs);
  if (seenNonces.has(nonce)) return false;

  // Best-effort Cache API check for custom-domain deployments (no-op on workers.dev or Node tests).
  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request("https://replay-guard.tuidui.internal/nonce/" + nonce, { method: "GET" });
  if (cacheStorage) {
    try {
      const hit = await cacheStorage.match(cacheKey);
      if (hit) {
        seenNonces.set(nonce, nowMs + NONCE_TTL_MS);
        return false;
      }
    } catch {
      // Ignore Cache API errors on runtimes where it is unavailable.
    }
  }

  seenNonces.set(nonce, nowMs + NONCE_TTL_MS);

  if (cacheStorage) {
    try {
      await cacheStorage.put(
        cacheKey,
        new Response("1", { headers: { "cache-control": "public, max-age=" + Math.ceil(NONCE_TTL_MS / 1000) } }),
      );
    } catch {
      // Ignore Cache API errors on runtimes where it is unavailable.
    }
  }
  return true;
}

async function readBodyWithLimit(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function decodeBase64(value: string, maxChars = 4_500_000): Uint8Array | null {
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxChars || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return null;
  try {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function detectImageMimeType(bytes: Uint8Array): SupportedImageMimeType | "image/gif" | null {
  if (bytes.byteLength >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a) {
    return "image/png";
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  if (bytes.byteLength >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return "image/gif";
  }
  return null;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000) +
    (((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0))
  );
}

function parseDimensions(bytes: Uint8Array, mimeType: SupportedImageMimeType): { width: number; height: number } | null {
  if (mimeType === "image/png") {
    if (bytes.byteLength < 24) return null;
    if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (mimeType === "image/jpeg") {
    let offset = 2;
    while (offset + 4 <= bytes.byteLength) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.byteLength) break;
      const marker = bytes[offset]!;
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (offset + 2 > bytes.byteLength) break;
      const length = readUint16BE(bytes, offset);
      if (length < 2 || offset + length > bytes.byteLength) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (length < 7 || offset + 7 > bytes.byteLength) return null;
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += length;
    }
    return null;
  }
  // WebP
  if (bytes.byteLength < 30) return null;
  const tag = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (tag === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = readUint16LE(bytes, 26) & 0x3fff;
    const height = readUint16LE(bytes, 28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (tag === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (tag === "VP8X") {
    const width = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
    const height = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

/** Accepts integer output sides within the model's documented 256-1920 range; anything else falls back to 768. */
/** True when Workers AI refused the request through its content filter (documented as error 3030). */
export function isContentFlaggedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const code = (error as { code?: unknown } | null)?.code;
  return code === 3030 || /\b3030\b/.test(message) || /has been flagged/i.test(message);
}

export function normalizeOutputSide(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return 768;
  if (value < 256 || value > 1920) return 768;
  return value;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST" || new URL(request.url).pathname !== ENDPOINT_PATH) {
      return json({ error: "not_found" }, 404);
    }
    if (!env.IMAGE_WORKER_SECRET || env.IMAGE_WORKER_SECRET.length < 32) {
      return json({ error: "worker_not_configured" }, 503);
    }

    // Reject missing or malformed auth headers BEFORE reading the request body.
    const nowMs = Date.now();
    const auth = parseAuthHeaders(request, nowMs);
    if (!auth) {
      return json({ error: "unauthorized" }, 401);
    }

    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      return json({ error: "unsupported_media_type" }, 415);
    }

    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const declaredLength = Number(contentLengthHeader);
      if (!Number.isFinite(declaredLength) || declaredLength < 0 || declaredLength > MAX_REQUEST_BYTES) {
        return json({ error: "request_too_large" }, 413);
      }
    }

    const rawBody = await readBodyWithLimit(request, MAX_REQUEST_BYTES);
    if (rawBody === null) {
      return json({ error: "request_too_large" }, 413);
    }

    if (!(await verifySignature(auth, rawBody, env.IMAGE_WORKER_SECRET))) {
      return json({ error: "unauthorized" }, 401);
    }

    // Record nonce only after HMAC verification succeeds so unauthenticated traffic cannot pollute it.
    if (!(await checkAndRecordNonce(auth.nonce, nowMs))) {
      return json({ error: "replayed_request" }, 409);
    }

    let input: { prompt?: unknown; imageBase64?: unknown; mimeType?: unknown; width?: unknown; height?: unknown };
    try {
      input = JSON.parse(rawBody) as typeof input;
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (!input || typeof input !== "object") {
      return json({ error: "invalid_json" }, 400);
    }

    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt || prompt.length > MAX_PROMPT_LENGTH) return json({ error: "invalid_prompt" }, 400);

    // Backward compatible: missing or invalid sizes still default to 768, as before.
    // Any integer from 256 to 1920 is accepted so edits can keep the source aspect ratio
    // (FLUX.2 Klein 4B on Workers AI accepts width/height in that range).
    const width = normalizeOutputSide(input.width);
    const height = normalizeOutputSide(input.height);
    const form = new FormData();
    form.append("prompt", prompt);
    form.append("width", String(width));
    form.append("height", String(height));

    if (input.imageBase64 !== undefined) {
      if (typeof input.imageBase64 !== "string") return json({ error: "invalid_image" }, 400);
      const bytes = decodeBase64(input.imageBase64, 2_800_000);
      if (!bytes?.byteLength) return json({ error: "invalid_image" }, 400);
      if (bytes.byteLength > MAX_REFERENCE_BYTES) return json({ error: "reference_image_too_large" }, 413);

      const detected = detectImageMimeType(bytes);
      if (detected !== "image/png" && detected !== "image/jpeg" && detected !== "image/webp") {
        return json({ error: "unsupported_image_type" }, 400);
      }
      if (input.mimeType !== undefined && input.mimeType !== detected) {
        return json({ error: "mime_type_mismatch" }, 400);
      }

      const dims = parseDimensions(bytes, detected);
      if (!dims) return json({ error: "invalid_image_dimensions" }, 400);
      if (dims.width > MAX_REFERENCE_DIMENSION || dims.height > MAX_REFERENCE_DIMENSION) {
        return json({ error: "reference_image_too_large" }, 400);
      }

      form.append(
        "input_image_0",
        new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: detected }),
        "reference-image",
      );
    }

    try {
      const multipart = new Response(form);
      const result = await env.AI.run(MODEL, {
        multipart: {
          body: multipart.body,
          contentType: multipart.headers.get("content-type") ?? "multipart/form-data",
        },
      });
      if (typeof result?.image !== "string" || !result.image) {
        return json({ error: "model_returned_no_image" }, 502);
      }
      const rawBase64 = result.image.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
      const image = decodeBase64(rawBase64, 14_000_000);
      if (!image?.byteLength) return json({ error: "model_returned_invalid_image" }, 502);

      const outputMime = detectImageMimeType(image);
      if (outputMime !== "image/png" && outputMime !== "image/jpeg" && outputMime !== "image/webp") {
        return json({ error: "model_returned_invalid_image" }, 502);
      }

      return new Response(image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) as ArrayBuffer, {
        headers: {
          "content-type": outputMime,
          "cache-control": "no-store",
          "x-tuidui-image-model": MODEL,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Workers AI image inference failed", message);
      // Cloudflare's hosted output filter rejects some prompts/images (error 3030, "Your output has been flagged").
      if (isContentFlaggedError(error)) return json({ error: "content_flagged" }, 422);
      return json({ error: "image_inference_failed" }, 502);
    }
  },
};

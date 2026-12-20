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
const MAX_REQUEST_BYTES = 5_000_000;
const MAX_PROMPT_LENGTH = 1_800;
const CLOCK_SKEW_MS = 60_000;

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

async function authorized(request: Request, rawBody: string, secret: string): Promise<boolean> {
  const timestamp = request.headers.get("x-tuidui-timestamp") ?? "";
  const signature = fromHex(request.headers.get("x-tuidui-signature") ?? "");
  const time = Number(timestamp);
  if (!/^\d{13}$/.test(timestamp) || !Number.isSafeInteger(time) || Math.abs(Date.now() - time) > CLOCK_SKEW_MS || !signature) {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signatureBuffer = signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.byteLength) as ArrayBuffer;
  return crypto.subtle.verify(
    "HMAC",
    key,
    signatureBuffer,
    new TextEncoder().encode(timestamp + "." + rawBody),
  );
}

function decodeBase64(value: string): Uint8Array | null {
  if (!value || value.length > 4_500_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/image") {
      return json({ error: "not_found" }, 404);
    }
    if (!env.IMAGE_WORKER_SECRET || env.IMAGE_WORKER_SECRET.length < 32) {
      return json({ error: "worker_not_configured" }, 503);
    }
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
      return json({ error: "request_too_large" }, 413);
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return json({ error: "request_too_large" }, 413);
    }
    if (!(await authorized(request, rawBody, env.IMAGE_WORKER_SECRET))) {
      return json({ error: "unauthorized" }, 401);
    }

    let input: { prompt?: unknown; imageBase64?: unknown; mimeType?: unknown; width?: unknown; height?: unknown };
    try {
      input = JSON.parse(rawBody) as typeof input;
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt || prompt.length > MAX_PROMPT_LENGTH) return json({ error: "invalid_prompt" }, 400);

    const width = input.width === 768 || input.width === 1024 ? input.width : 768;
    const height = input.height === 768 || input.height === 1024 ? input.height : 768;
    const form = new FormData();
    form.append("prompt", prompt);
    form.append("width", String(width));
    form.append("height", String(height));

    if (input.imageBase64 !== undefined) {
      if (typeof input.imageBase64 !== "string") return json({ error: "invalid_image" }, 400);
      const bytes = decodeBase64(input.imageBase64);
      if (!bytes?.byteLength) return json({ error: "invalid_image" }, 400);
      const mimeType = typeof input.mimeType === "string" && /^image\/(jpeg|png|webp)$/.test(input.mimeType)
        ? input.mimeType
        : "image/jpeg";
      form.append("input_image_0", new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: mimeType }), "reference-image");
    }

    try {
      const multipart = new Response(form);
      const result = await env.AI.run(MODEL, {
        multipart: {
          body: multipart.body,
          contentType: multipart.headers.get("content-type") ?? "multipart/form-data",
        },
      });
      if (typeof result.image !== "string" || !result.image) {
        return json({ error: "model_returned_no_image" }, 502);
      }
      const image = decodeBase64(result.image);
      if (!image?.byteLength) return json({ error: "model_returned_invalid_image" }, 502);
      return new Response(image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) as ArrayBuffer, {
        headers: {
          "content-type": "image/png",
          "cache-control": "no-store",
          "x-tuidui-image-model": MODEL,
        },
      });
    } catch (error) {
      console.error("Workers AI image inference failed", error instanceof Error ? error.message : "unknown");
      return json({ error: "image_inference_failed" }, 502);
    }
  },
};

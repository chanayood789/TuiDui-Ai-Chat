import { createHmac } from "node:crypto";
import type { AppConfig } from "@/src/config";
import type { FileStore } from "@/src/files/store";

const MAX_INPUT_BYTES = 3_500_000;
const MAX_OUTPUT_BYTES = 10_000_000;

export interface ImageGenerationInput {
  userId: string;
  prompt: string;
  image?: { bytes: Uint8Array; mimeType: string };
}

function endpoint(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Image worker URL must be a clean HTTPS URL");
  }
  return url.toString();
}

export async function generateImage(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
  input: Omit<ImageGenerationInput, "userId">,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  if (!config.imageWorkerUrl || config.imageWorkerSecret.length < 32) {
    throw new Error("Image generation is not configured");
  }
  const prompt = input.prompt.trim().slice(0, 1800);
  if (!prompt) throw new Error("Image prompt is empty");
  if (input.image && input.image.bytes.byteLength > MAX_INPUT_BYTES) {
    throw new Error("Reference image is too large");
  }
  const body = JSON.stringify({
    prompt,
    ...(input.image
      ? { imageBase64: Buffer.from(input.image.bytes).toString("base64"), mimeType: input.image.mimeType }
      : {}),
    width: 768,
    height: 768,
  });
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", config.imageWorkerSecret)
    .update(timestamp + "." + body)
    .digest("hex");
  const response = await fetchImpl(endpoint(config.imageWorkerUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-tuidui-timestamp": timestamp,
      "x-tuidui-signature": signature,
    },
    body,
    signal: AbortSignal.timeout(90_000),
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("Image worker failed: HTTP " + response.status + (detail ? " " + detail.slice(0, 120) : ""));
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("image/")) {
    throw new Error("Image worker returned a non-image response");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > MAX_OUTPUT_BYTES) {
    throw new Error("Generated image size is invalid");
  }
  return bytes;
}

export async function generateAndStoreImage(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
  files: FileStore,
  input: ImageGenerationInput,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const bytes = await generateImage(config, input, fetchImpl);
  const stored = await files.save({
    userId: input.userId,
    filename: "generated-" + Date.now() + ".png",
    bytes,
    contentType: "image/png",
  });
  if (!stored.stored || !stored.url) {
    if (stored.pathname) await files.remove?.(stored.pathname);
    throw new Error("Generated image could not be stored safely");
  }
  return stored.url;
}

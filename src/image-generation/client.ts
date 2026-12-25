import { createHmac, randomBytes } from "node:crypto";
import type { AppConfig } from "@/src/config";
import type { Repository } from "@/src/db/repository";
import type { FileStore } from "@/src/files/store";
import type { StoredGeneratedImage } from "@/src/image-generation/stored";
import { restoreOriginalDetail } from "@/src/image-generation/restore-detail";
import {
  chooseEditOutputSize,
  EDIT_PRESERVE_INSTRUCTION,
  normalizeEditOutput,
  readOrientedAspect,
} from "@/src/image-generation/edit-size";
import {
  detectImageMimeType,
  extensionForImageMimeType,
  isSupportedImageMimeType,
  type SupportedImageMimeType,
} from "@/src/image-generation/format";
import {
  ImagePreparationError,
  prepareReferenceImage,
  type PreparedReferenceImage,
} from "@/src/image-generation/prepare";
import {
  DAILY_GLOBAL_CAP_CENTI_NEURONS,
  DAILY_USER_CAP_CENTI_NEURONS,
  estimateImageCentiNeurons,
  quotaErrorMessage,
  utcDateKey,
} from "@/src/image-generation/quota";

export const DEFAULT_IMAGE_WIDTH = 768;
export const DEFAULT_IMAGE_HEIGHT = 768;
/** Keep well inside LINE's ~30s replyToken window so replies don't fall back to push quota. */
export const DEFAULT_IMAGE_WORKER_TIMEOUT_MS = 25_000;
const MAX_PREPARED_INPUT_BYTES = 2_000_000;
const MAX_OUTPUT_BYTES = 10_000_000;

export type ImageGenerationErrorCode =
  | "not_configured"
  | "invalid_config"
  | "invalid_prompt"
  | "user_cap"
  | "global_cap"
  | "quota_unavailable"
  | "timeout"
  | "worker_error"
  | "content_flagged"
  | "worker_busy"
  | "invalid_output"
  | "storage_full"
  | "storage_check_failed"
  | "storage_failed";

export class ImageGenerationError extends Error {
  readonly code: ImageGenerationErrorCode;
  readonly userMessage: string;

  constructor(code: ImageGenerationErrorCode, message: string, userMessage: string) {
    super(message);
    this.name = "ImageGenerationError";
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface ImageGenerationInput {
  userId: string;
  prompt: string;
  image?: { bytes: Uint8Array; mimeType?: string };
  width?: number;
  height?: number;
}

export interface GeneratedImageResult {
  bytes: Uint8Array;
  mimeType: SupportedImageMimeType;
}

export interface ImageGenerationOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  nonceFactory?: () => string;
  globalCapCentiNeurons?: number;
  userCapCentiNeurons?: number;
}

/**
 * Returns true only when both IMAGE_WORKER_URL and a >=32-char IMAGE_WORKER_SECRET are set.
 * When false, create and edit commands must fall through to the bot's normal main-branch path.
 */
export function isImageWorkerConfigured(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
): boolean {
  return Boolean(config.imageWorkerUrl.trim() && config.imageWorkerSecret.trim().length >= 32);
}

/**
 * Accepts either the bare Worker origin (https://worker.example.workers.dev) or the full
 * /v1/image endpoint (with or without trailing slash), and rejects insecure or unexpected URLs.
 */
export function resolveImageWorkerEndpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ImageGenerationError(
      "invalid_config",
      "Image worker URL is invalid",
      "การตั้งค่า URL ของระบบสร้างรูปไม่ถูกต้องครับ",
    );
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
    throw new ImageGenerationError(
      "invalid_config",
      "Image worker URL must be a clean HTTPS URL",
      "การตั้งค่า URL ของระบบสร้างรูปต้องเป็น HTTPS ที่สะอาดครับ",
    );
  }
  const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/" || normalizedPath === "/v1/image") {
    url.pathname = "/v1/image";
    return url.toString();
  }
  throw new ImageGenerationError(
    "invalid_config",
    "Image worker URL path must be / or /v1/image",
    "การตั้งค่า path ของระบบสร้างรูปไม่ถูกต้องครับ (ต้องเป็น / หรือ /v1/image)",
  );
}

/**
 * Matches explicit Thai image-generation commands while avoiding compound phrases such as
 * "สร้างภาพรวม", "สร้างภาพลักษณ์", "ออกแบบรูปแบบ", "สร้างรูปธรรม", etc.
 */
const IMAGE_GENERATE_COMMAND =
  /^(?:ช่วย)?(?:สร้าง|วาด|ออกแบบ)(?:รูปภาพ|รูป(?!แบบ|ธรรม|การ|คดี|ประโยค|เกม|ร่าง)|ภาพ(?!รวม|ลักษณ์|พจน์|สะท้อน|จำ|กว้าง|ใหญ่|ฉาย))(?:ให้หน่อย|หน่อย|ให้ที)?\s*[:：]?\s*(.*)$/u;

export function parseImageGenerateCommand(text: string): { prompt: string } | null {
  const match = IMAGE_GENERATE_COMMAND.exec(text.trim());
  if (!match) return null;
  return { prompt: (match[1] ?? "").trim() };
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError";
}

export async function generateImage(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
  input: {
    prompt: string;
    image?: { bytes: Uint8Array; mimeType: SupportedImageMimeType };
    width?: number;
    height?: number;
  },
  options: Pick<ImageGenerationOptions, "fetchImpl" | "now" | "timeoutMs" | "nonceFactory"> = {},
): Promise<GeneratedImageResult> {
  if (!isImageWorkerConfigured(config)) {
    throw new ImageGenerationError(
      "not_configured",
      "Image generation is not configured",
      "ตอนนี้ยังไม่ได้เปิดใช้งานระบบสร้างรูปครับ",
    );
  }
  let prompt = input.prompt.trim().slice(0, 1800);
  if (!prompt) {
    throw new ImageGenerationError(
      "invalid_prompt",
      "Image prompt is empty",
      "บอกลักษณะรูปที่อยากให้สร้างเพิ่มอีกนิดนะครับ",
    );
  }
  if (input.image && input.image.bytes.byteLength > MAX_PREPARED_INPUT_BYTES) {
    throw new ImageGenerationError(
      "worker_error",
      "Reference image is too large",
      "ไฟล์รูปมีขนาดใหญ่เกินไปครับ ลองส่งรูปที่เล็กลงแล้วลองใหม่นะครับ",
    );
  }

  const endpointUrl = resolveImageWorkerEndpoint(config.imageWorkerUrl);
  const width = input.width ?? DEFAULT_IMAGE_WIDTH;
  const height = input.height ?? DEFAULT_IMAGE_HEIGHT;
  const body = JSON.stringify({
    prompt,
    ...(input.image
      ? { imageBase64: Buffer.from(input.image.bytes).toString("base64"), mimeType: input.image.mimeType }
      : {}),
    width,
    height,
  });

  const now = options.now ?? (() => new Date());
  const timestamp = String(now().getTime());
  const nonce = (options.nonceFactory ?? (() => randomBytes(16).toString("hex")))();
  const signature = createHmac("sha256", config.imageWorkerSecret.trim())
    .update(timestamp + "." + nonce + ".POST./v1/image." + body)
    .digest("hex");

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_IMAGE_WORKER_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tuidui-timestamp": timestamp,
        "x-tuidui-nonce": nonce,
        "x-tuidui-signature": signature,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new ImageGenerationError(
        "timeout",
        "Image worker request timed out after " + timeoutMs + "ms",
        "สร้างรูปใช้เวลานานเกินไปครับ เพื่อไม่ให้ค้างจึงยกเลิกก่อน ลองใหม่อีกครั้งนะครับ",
      );
    }
    throw new ImageGenerationError(
      "worker_error",
      "Image worker request failed: " + (error instanceof Error ? error.message : "unknown"),
      "เชื่อมต่อระบบสร้างรูปไม่สำเร็จครับ ลองใหม่อีกครั้งภายหลังนะครับ",
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const failure = "Image worker failed: HTTP " + response.status + (detail ? " " + detail.slice(0, 120) : "");
    if (detail.includes("content_flagged")) {
      throw new ImageGenerationError(
        "content_flagged",
        failure,
        "ระบบ AI ไม่ยอมสร้างรูปตามคำขอนี้ครับ ตัวกรองเนื้อหาของโมเดลปฏิเสธคำสั่งหรือรูปนี้ (เช่น ชื่อตัวการ์ตูน ตัวละคร หรือแบรนด์ที่มีลิขสิทธิ์) ลองใช้คำขออื่นที่ไม่ติดตัวกรองนี้ได้ครับ",
      );
    }
    if (response.status === 429) {
      throw new ImageGenerationError(
        "worker_busy",
        failure,
        "ตอนนี้ระบบสร้างรูปฟรีถูกใช้งานครบจำนวนที่ให้บริการได้ชั่วคราวครับ ลองใหม่ภายหลังนะครับ",
      );
    }
    if (response.status === 401 || response.status === 403 || response.status === 503) {
      throw new ImageGenerationError(
        "worker_error",
        failure,
        "ระบบสร้างรูปยังไม่พร้อมใช้งานครับ ลองใหม่อีกครั้งภายหลังนะครับ",
      );
    }
    throw new ImageGenerationError(
      "worker_error",
      failure,
      "ระบบสร้างรูปขัดข้องชั่วคราวครับ ลองใหม่อีกครั้งภายหลังได้ครับ",
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("image/")) {
    throw new ImageGenerationError(
      "invalid_output",
      "Image worker returned a non-image response",
      "ระบบสร้างรูปส่งข้อมูลกลับมาไม่ถูกต้องครับ ลองใหม่อีกครั้งนะครับ",
    );
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > MAX_OUTPUT_BYTES) {
    throw new ImageGenerationError(
      "invalid_output",
      "Generated image size is invalid",
      "ขนาดไฟล์รูปที่สร้างไม่ถูกต้องครับ ลองใหม่อีกครั้งนะครับ",
    );
  }

  const detectedMime = detectImageMimeType(bytes);
  if (!isSupportedImageMimeType(detectedMime)) {
    throw new ImageGenerationError(
      "invalid_output",
      "Image worker returned an unrecognized image format",
      "ไฟล์รูปที่ระบบสร้างกลับมาไม่รองรับครับ ลองใหม่อีกครั้งนะครับ",
    );
  }

  return { bytes, mimeType: detectedMime };
}

export async function generateAndStoreImage(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
  files: FileStore,
  repo: Pick<Repository, "reserveImageQuota" | "refundImageQuota">,
  input: ImageGenerationInput,
  options: ImageGenerationOptions = {},
): Promise<string> {
  return (await generateAndStoreImageDetailed(config, files, repo, input, options)).url;
}

/** Same as generateAndStoreImage, but also returns the stored bytes so a LINE image message can be prepared. */
export async function generateAndStoreImageDetailed(
  config: Pick<AppConfig, "imageWorkerUrl" | "imageWorkerSecret">,
  files: FileStore,
  repo: Pick<Repository, "reserveImageQuota" | "refundImageQuota">,
  input: ImageGenerationInput,
  options: ImageGenerationOptions = {},
): Promise<StoredGeneratedImage> {
  if (!isImageWorkerConfigured(config)) {
    throw new ImageGenerationError(
      "not_configured",
      "Image generation is not configured",
      "ตอนนี้ยังไม่ได้เปิดใช้งานระบบสร้างรูปครับ",
    );
  }
  let prompt = input.prompt.trim().slice(0, 1800);
  if (!prompt) {
    throw new ImageGenerationError(
      "invalid_prompt",
      "Image prompt is empty",
      "บอกลักษณะรูปที่อยากให้สร้างเพิ่มอีกนิดนะครับ",
    );
  }

  // Validate and resize reference image BEFORE reserving daily quota so unreadable images don't waste quota.
  let prepared: PreparedReferenceImage | undefined;
  let editSize: { width: number; height: number } | null = null;
  if (input.image) {
    prepared = await prepareReferenceImage(input.image.bytes);
    // Keep the original aspect ratio (after EXIF orientation) instead of always returning 768x768.
    const aspect = (await readOrientedAspect(input.image.bytes)) ?? { width: prepared.width, height: prepared.height };
    editSize = chooseEditOutputSize(aspect.width, aspect.height);
    prompt = (prompt.slice(0, 1800 - EDIT_PRESERVE_INSTRUCTION.length) + EDIT_PRESERVE_INSTRUCTION).trim();
  }

  const width = input.width ?? editSize?.width ?? DEFAULT_IMAGE_WIDTH;
  const height = input.height ?? editSize?.height ?? DEFAULT_IMAGE_HEIGHT;
  const now = options.now ?? (() => new Date());
  const costCentiNeurons = estimateImageCentiNeurons({
    outputWidth: width,
    outputHeight: height,
    inputImage: prepared ? { width: prepared.width, height: prepared.height } : undefined,
  });

  // Fail closed if daily quota cannot be read or is exceeded.
  let reservation;
  try {
    reservation = await repo.reserveImageQuota({
      lineUserId: input.userId,
      utcDate: utcDateKey(now()),
      costCentiNeurons,
      globalLimitCentiNeurons: options.globalCapCentiNeurons ?? DAILY_GLOBAL_CAP_CENTI_NEURONS,
      userLimitCentiNeurons: options.userCapCentiNeurons ?? DAILY_USER_CAP_CENTI_NEURONS,
    });
  } catch (error) {
    console.error("image quota reservation failed", error instanceof Error ? error.message : "unknown");
    throw new ImageGenerationError(
      "quota_unavailable",
      "Image quota counter is unavailable",
      quotaErrorMessage("quota_unavailable"),
    );
  }

  if (!reservation.allowed) {
    throw new ImageGenerationError(
      reservation.reason,
      "Image daily quota denied: " + reservation.reason,
      quotaErrorMessage(reservation.reason),
    );
  }

  let generated: GeneratedImageResult;
  try {
    generated = await generateImage(
      config,
      {
        prompt,
        width,
        height,
        ...(prepared ? { image: { bytes: prepared.bytes, mimeType: prepared.mimeType } } : {}),
      },
      options,
    );
  } catch (error) {
    // The Worker answered with an error, so no image was produced. Give the reservation back,
    // except on timeout, where the model may still have run and spent Neurons.
    if (
      error instanceof ImageGenerationError &&
      (error.code === "worker_error" || error.code === "content_flagged" || error.code === "worker_busy") &&
      repo.refundImageQuota
    ) {
      await repo
        .refundImageQuota({
          lineUserId: input.userId,
          utcDate: utcDateKey(now()),
          costCentiNeurons,
          globalLimitCentiNeurons: options.globalCapCentiNeurons ?? DAILY_GLOBAL_CAP_CENTI_NEURONS,
          userLimitCentiNeurons: options.userCapCentiNeurons ?? DAILY_USER_CAP_CENTI_NEURONS,
        })
        .catch((refundError) => {
          console.error("image quota refund failed", refundError instanceof Error ? refundError.message : "unknown");
        });
    }
    throw error;
  }

  let outputBytes = generated.bytes;
  let outputMime: string = generated.mimeType;
  if (editSize && width === editSize.width && height === editSize.height) {
    const normalized = await normalizeEditOutput(generated.bytes, generated.mimeType, editSize);
    outputBytes = normalized.bytes;
    outputMime = normalized.mimeType;
  }
  // For edits, put unchanged areas of the user's photo back at its own resolution when it is safe to do so.
  if (input.image && editSize) {
    const restored = await restoreOriginalDetail(input.image.bytes, outputBytes, outputMime);
    if (restored.applied) {
      outputBytes = restored.bytes;
      outputMime = restored.mimeType;
    }
    console.info(
      "edit detail restore",
      JSON.stringify({
        applied: restored.applied,
        reason: restored.reason,
        ms: restored.ms,
        alignScore: restored.alignScore === undefined ? undefined : Number(restored.alignScore.toFixed(3)),
        changedFraction: restored.changedFraction === undefined ? undefined : Number(restored.changedFraction.toFixed(3)),
      }),
    );
  }
  const ext = extensionForImageMimeType(outputMime as SupportedImageMimeType);
  const stored = await files.save({
    userId: input.userId,
    filename: "generated-" + now().getTime() + "." + ext,
    bytes: outputBytes,
    contentType: outputMime,
  });

  if (!stored.stored || !stored.url) {
    if (stored.pathname) await files.remove?.(stored.pathname);
    if (stored.reason === "storage_full") {
      throw new ImageGenerationError(
        "storage_full",
        "Generated image could not be stored: storage_full",
        "สร้างรูปเสร็จแล้วแต่พื้นที่จัดเก็บเต็มครับ (9.5 GB) กรุณาลบไฟล์เก่าก่อนแล้วลองใหม่ครับ",
      );
    }
    if (stored.reason === "storage_check_failed") {
      throw new ImageGenerationError(
        "storage_check_failed",
        "Generated image could not be stored: storage_check_failed",
        "สร้างรูปเสร็จแล้วแต่ตรวจสอบพื้นที่จัดเก็บไม่ได้ครับ เพื่อป้องกันค่าใช้จ่ายจึงยังไม่บันทึก ลองใหม่ภายหลังครับ",
      );
    }
    throw new ImageGenerationError(
      "storage_failed",
      "Generated image could not be stored safely",
      "สร้างรูปเสร็จแล้วแต่บันทึกลงพื้นที่จัดเก็บไม่สำเร็จครับ ลองใหม่อีกครั้งภายหลังนะครับ",
    );
  }

  return { url: stored.url, pathname: stored.pathname, bytes: outputBytes, mimeType: outputMime };
}

export { ImagePreparationError };

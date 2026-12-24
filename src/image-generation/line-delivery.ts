import sharp from "sharp";
import type { FileStore } from "@/src/files/store";
import { detectImageMimeType } from "@/src/image-generation/format";
import type { StoredGeneratedImage } from "@/src/image-generation/stored";

/**
 * LINE image message limits (Messaging API reference, "Image message"):
 * HTTPS URLs of at most 2000 characters, JPEG or PNG only,
 * originalContentUrl at most 10 MB, previewImageUrl at most 1 MB.
 */
export const LINE_IMAGE_URL_MAX_CHARS = 2000;
export const LINE_IMAGE_ORIGINAL_MAX_BYTES = 10 * 1024 * 1024;
export const LINE_IMAGE_PREVIEW_MAX_BYTES = 1024 * 1024;
/** Longest side of a generated preview. LINE recommends previews around 240 px; 480 keeps it sharp on high-density screens. */
export const LINE_PREVIEW_MAX_SIDE = 480;

export interface LineImageUrls {
  originalContentUrl: string;
  previewImageUrl: string;
}

export function isLineFetchableUrl(url: string | null | undefined): url is string {
  if (!url || url.length > LINE_IMAGE_URL_MAX_CHARS) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

function isLineImageType(mime: string | null): mime is "image/jpeg" | "image/png" {
  return mime === "image/jpeg" || mime === "image/png";
}

/**
 * Prepares the URLs for a LINE image message.
 * - The original is converted to JPEG when the model returned WebP.
 * - A separate, smaller JPEG preview is stored when the original is not already a small JPEG/PNG.
 * Returns null when a LINE-compatible image cannot be produced, so the caller can fall back to the link card.
 * The stored files keep the existing private, signed-URL scheme (7-day lifetime).
 */
export async function buildLineImageUrls(
  files: FileStore,
  userId: string,
  image: StoredGeneratedImage,
): Promise<LineImageUrls | null> {
  try {
    const detected = detectImageMimeType(image.bytes);
    let originalUrl = image.url;
    let originalBytes = image.bytes;
    let originalIsLineType = isLineImageType(detected);

    if (!originalIsLineType) {
      const jpeg = await sharp(image.bytes, { failOn: "error" }).rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer();
      if (jpeg.byteLength > LINE_IMAGE_ORIGINAL_MAX_BYTES) return null;
      const saved = await files.save({
        userId,
        filename: "line-" + Date.now() + ".jpg",
        bytes: new Uint8Array(jpeg),
        contentType: "image/jpeg",
      });
      if (!saved.stored || !saved.url) return null;
      originalUrl = saved.url;
      originalBytes = new Uint8Array(jpeg);
      originalIsLineType = true;
    }

    if (originalBytes.byteLength > LINE_IMAGE_ORIGINAL_MAX_BYTES) return null;
    if (!isLineFetchableUrl(originalUrl)) return null;

    if (originalBytes.byteLength <= LINE_IMAGE_PREVIEW_MAX_BYTES) {
      return { originalContentUrl: originalUrl, previewImageUrl: originalUrl };
    }

    const preview = await sharp(originalBytes, { failOn: "error" })
      .rotate()
      .resize({ width: LINE_PREVIEW_MAX_SIDE, height: LINE_PREVIEW_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
    if (preview.byteLength > LINE_IMAGE_PREVIEW_MAX_BYTES) return null;
    const savedPreview = await files.save({
      userId,
      filename: "line-preview-" + Date.now() + ".jpg",
      bytes: new Uint8Array(preview),
      contentType: "image/jpeg",
    });
    if (!savedPreview.stored || !isLineFetchableUrl(savedPreview.url)) return null;
    return { originalContentUrl: originalUrl, previewImageUrl: savedPreview.url };
  } catch (error) {
    console.error("LINE image preview preparation failed", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

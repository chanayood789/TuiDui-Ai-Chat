import sharp, { type Metadata, type OutputInfo } from "sharp";
import { detectImageMimeType, type SupportedImageMimeType } from "@/src/image-generation/format";

export const MAX_REFERENCE_INPUT_BYTES = 10_000_000;
export const MAX_DECODED_PIXELS = 25_000_000;
/** FLUX.2 Klein 4B requires every reference image to be smaller than 512x512. */
export const MAX_REFERENCE_DIMENSION = 511;
export const MAX_PREPARED_BYTES = 1_500_000;

export type ImagePreparationErrorCode =
  | "empty"
  | "too_large"
  | "too_many_pixels"
  | "unsupported_format"
  | "unreadable";

export class ImagePreparationError extends Error {
  readonly code: ImagePreparationErrorCode;
  readonly userMessage: string;

  constructor(code: ImagePreparationErrorCode, message: string, userMessage: string) {
    super(message);
    this.name = "ImagePreparationError";
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface PreparedReferenceImage {
  bytes: Uint8Array;
  mimeType: SupportedImageMimeType;
  width: number;
  height: number;
}

const ALLOWED_SHARP_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);

function isPixelLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /pixel limit/i.test(message);
}

/**
 * Validates, auto-orients (EXIF), and resizes a user reference image so that
 * both dimensions are strictly smaller than 512x512 while preserving aspect ratio.
 * Never relabels bytes: output mimeType always matches the encoded bytes.
 */
export async function prepareReferenceImage(inputBytes: Uint8Array): Promise<PreparedReferenceImage> {
  if (!inputBytes.byteLength) {
    throw new ImagePreparationError(
      "empty",
      "Reference image is empty",
      "ไม่พบข้อมูลไฟล์รูปภาพครับ ลองส่งรูปใหม่อีกครั้งนะครับ",
    );
  }
  if (inputBytes.byteLength > MAX_REFERENCE_INPUT_BYTES) {
    throw new ImagePreparationError(
      "too_large",
      "Reference image exceeds input byte limit",
      "ไฟล์รูปมีขนาดใหญ่เกินไปครับ (เกิน 10 MB) ลองย่อขนาดหรือแคปหน้าจอแล้วส่งใหม่นะครับ",
    );
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(inputBytes, {
      limitInputPixels: MAX_DECODED_PIXELS,
      failOn: "error",
      animated: false,
    }).metadata();
  } catch (error) {
    if (isPixelLimitError(error)) {
      throw new ImagePreparationError(
        "too_many_pixels",
        "Reference image exceeds decoded pixel limit",
        "รูปภาพมีความละเอียดสูงเกินไปครับ ลองย่อขนาดหรือแคปหน้าจอแล้วส่งใหม่อีกครั้งครับ",
      );
    }
    throw new ImagePreparationError(
      "unreadable",
      "Reference image could not be decoded",
      "อ่านไฟล์รูปนี้ไม่ได้ครับ ไฟล์อาจเสียหายหรือไม่ใช่รูปภาพที่รองรับ ลองส่งรูป JPEG, PNG หรือ WebP ใหม่อีกครั้งครับ",
    );
  }

  const format = metadata.format ?? "";
  if (!ALLOWED_SHARP_FORMATS.has(format)) {
    throw new ImagePreparationError(
      "unsupported_format",
      "Unsupported reference image format: " + (format || "unknown"),
      "ยังไม่รองรับไฟล์รูปชนิดนี้สำหรับการแก้รูปครับ กรุณาส่งรูปเป็น JPEG, PNG หรือ WebP แทนครับ",
    );
  }
  if (format === "gif" && (metadata.pages ?? 1) > 1) {
    throw new ImagePreparationError(
      "unsupported_format",
      "Animated GIF is not supported for image editing",
      "ยังไม่รองรับไฟล์ GIF แบบเคลื่อนไหวสำหรับการแก้รูปครับ กรุณาส่งรูปภาพนิ่ง (JPEG, PNG หรือ WebP) แทนครับ",
    );
  }

  try {
    const pipeline = sharp(inputBytes, {
      limitInputPixels: MAX_DECODED_PIXELS,
      failOn: "error",
      animated: false,
    })
      .rotate()
      .resize({
        width: MAX_REFERENCE_DIMENSION,
        height: MAX_REFERENCE_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      });

    let targetMime: SupportedImageMimeType;
    let output: { data: Buffer; info: OutputInfo };

    if ((format === "png" || format === "gif") && metadata.hasAlpha) {
      targetMime = "image/png";
      output = await pipeline.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
      if (output.data.byteLength > MAX_PREPARED_BYTES) {
        targetMime = "image/webp";
        output = await sharp(output.data).webp({ quality: 88 }).toBuffer({ resolveWithObject: true });
      }
    } else if (format === "webp") {
      targetMime = "image/webp";
      output = await pipeline.webp({ quality: 88 }).toBuffer({ resolveWithObject: true });
    } else {
      targetMime = "image/jpeg";
      output = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    }

    const bytes = new Uint8Array(output.data.buffer, output.data.byteOffset, output.data.byteLength);
    if (
      !bytes.byteLength ||
      bytes.byteLength > MAX_PREPARED_BYTES ||
      output.info.width <= 0 ||
      output.info.height <= 0 ||
      output.info.width >= 512 ||
      output.info.height >= 512
    ) {
      throw new ImagePreparationError(
        "unreadable",
        "Prepared reference image did not satisfy dimension or size limits",
        "เตรียมรูปสำหรับแก้ไขไม่สำเร็จครับ ลองส่งรูปอื่นหรือแคปหน้าจอแล้วลองใหม่นะครับ",
      );
    }

    const detected = detectImageMimeType(bytes);
    if (detected !== targetMime) {
      throw new ImagePreparationError(
        "unreadable",
        "Prepared reference image format verification failed",
        "เตรียมรูปสำหรับแก้ไขไม่สำเร็จครับ ลองส่งรูปใหม่อีกครั้งนะครับ",
      );
    }

    return {
      bytes,
      mimeType: targetMime,
      width: output.info.width,
      height: output.info.height,
    };
  } catch (error) {
    if (error instanceof ImagePreparationError) throw error;
    if (isPixelLimitError(error)) {
      throw new ImagePreparationError(
        "too_many_pixels",
        "Reference image exceeds decoded pixel limit",
        "รูปภาพมีความละเอียดสูงเกินไปครับ ลองย่อขนาดหรือแคปหน้าจอแล้วส่งใหม่อีกครั้งครับ",
      );
    }
    throw new ImagePreparationError(
      "unreadable",
      "Reference image resize failed",
      "อ่านหรือย่อไฟล์รูปนี้ไม่ได้ครับ ไฟล์อาจเสียหาย ลองส่งรูปใหม่อีกครั้งครับ",
    );
  }
}

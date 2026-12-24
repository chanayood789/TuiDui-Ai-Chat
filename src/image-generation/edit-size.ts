import sharp from "sharp";

/**
 * Output size rules for edits (Cloudflare changelog for @cf/black-forest-labs/flux-2-klein-4b:
 * width/height integers, range 256-1920. Black Forest Labs documents a step of 16 pixels.)
 * Cloudflare bills any output up to 1 MP (1024x1024) at the 1 MP price, so edits stay at or below 1 MP
 * and never cost more than today's 768x768 edits.
 */
export const EDIT_MIN_SIDE = 256;
export const EDIT_MAX_SIDE = 1920;
export const EDIT_STEP = 16;
export const EDIT_MAX_PIXELS = 1024 * 1024;

export interface EditOutputSize {
  width: number;
  height: number;
}

/** Reads the aspect ratio of an image after applying its EXIF orientation. Returns null if unreadable. */
export async function readOrientedAspect(bytes: Uint8Array): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: 25_000_000, failOn: "error", animated: false }).metadata();
    let width = meta.width ?? 0;
    let height = meta.height ?? 0;
    const orientation = meta.orientation ?? 1;
    if (orientation >= 5 && orientation <= 8) [width, height] = [height, width];
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  } catch {
    return null;
  }
}

/**
 * Picks model-allowed output dimensions (multiples of 16, 256-1920 per side, <= 1 MP) whose aspect
 * ratio is closest to the source. Returns null when the source is (near) square, so the
 * caller keeps the existing 768x768 output.
 */
export function chooseEditOutputSize(sourceWidth: number, sourceHeight: number): EditOutputSize | null {
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) return null;
  const ratio = sourceWidth / sourceHeight;
  if (Math.abs(Math.log(ratio)) < Math.log(1.03)) return null;

  let best: (EditOutputSize & { error: number; pixels: number }) | null = null;
  for (let width = EDIT_MIN_SIDE; width <= EDIT_MAX_SIDE; width += EDIT_STEP) {
    for (let height = EDIT_MIN_SIDE; height <= EDIT_MAX_SIDE; height += EDIT_STEP) {
      const pixels = width * height;
      if (pixels > EDIT_MAX_PIXELS) continue;
      const error = Math.abs(Math.log(width / height / ratio));
      if (
        !best ||
        error < best.error - 1e-9 ||
        (Math.abs(error - best.error) <= 1e-9 && pixels > best.pixels)
      ) {
        best = { width, height, error, pixels };
      }
    }
  }
  return best ? { width: best.width, height: best.height } : null;
}

/**
 * If the model rounded the output to a different size, rescale it to the requested size.
 * The requested size already has the source ratio, so this is a uniform rescale (no crop, no padding).
 * Only applied when the returned ratio is within 3% of the requested one; otherwise the output is kept.
 */
export async function normalizeEditOutput(
  bytes: Uint8Array,
  mimeType: string,
  target: EditOutputSize,
): Promise<{ bytes: Uint8Array; mimeType: string; adjusted: boolean }> {
  try {
    const meta = await sharp(bytes, { failOn: "error" }).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (!w || !h || (w === target.width && h === target.height)) return { bytes, mimeType, adjusted: false };
    const ratioDiff = Math.abs(Math.log(w / h / (target.width / target.height)));
    if (ratioDiff > Math.log(1.03)) return { bytes, mimeType, adjusted: false };
    let pipeline = sharp(bytes, { failOn: "error" }).resize(target.width, target.height, { fit: "fill", kernel: "lanczos3" });
    if (mimeType === "image/png") pipeline = pipeline.png({ compressionLevel: 9 });
    else if (mimeType === "image/webp") pipeline = pipeline.webp({ quality: 90 });
    else pipeline = pipeline.jpeg({ quality: 92, mozjpeg: true });
    const out = await pipeline.toBuffer();
    return { bytes: new Uint8Array(out), mimeType, adjusted: true };
  } catch {
    return { bytes, mimeType, adjusted: false };
  }
}

export const EDIT_PRESERVE_INSTRUCTION =
  " Edit only what is requested. Keep the same framing, camera angle, composition, subject size and position, aspect ratio, and everything else in the image unchanged.";

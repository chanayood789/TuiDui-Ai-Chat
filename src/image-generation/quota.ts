/**
 * Cloudflare Workers AI FLUX.2 Klein 4B neuron accounting (exact centi-neurons = 1/100 neuron).
 * - Workers AI Free allocation: 10,000 neurons/day, resets at 00:00 UTC (07:00 Asia/Bangkok).
 * - Output: 104.20 neurons per MP (1024x1024), with outputs below 1 MP billed at the 1 MP minimum.
 * - Input reference tile (512x512, rounded up): 5.37 neurons = 537 centi-neurons.
 * - For 768x768 output: ceil(768/512) * ceil(768/512) = 4 tiles = 104.20 neurons (generate)
 *   or 4 output + 1 input tile (< 512x512) = 109.57 neurons (edit).
 * - Global daily cap: 4,000 neurons/day (40% of 10,000 -> 6,000 neurons headroom for other use).
 *   That allows up to 38 text-to-image generations or 36 edits per UTC day overall.
 * - Per-user daily cap: 600 neurons/day -> up to 5 generations (521.00) or 5 edits (547.85) per user/UTC day.
 */
export const TILE_SIZE = 512;
export const OUTPUT_NEURONS_PER_TILE_CENTI = 2_605;
export const INPUT_NEURONS_PER_TILE_CENTI = 537;

export const DAILY_GLOBAL_CAP_CENTI_NEURONS = 400_000; // 4,000.00 neurons/day
export const DAILY_USER_CAP_CENTI_NEURONS = 60_000; // 600.00 neurons/day

export type ImageQuotaDenyReason = "global_cap" | "user_cap" | "quota_unavailable";

export interface ImageQuotaReservationInput {
  lineUserId: string;
  utcDate: string;
  costCentiNeurons: number;
  globalLimitCentiNeurons: number;
  userLimitCentiNeurons: number;
}

export type ImageQuotaReservationResult =
  | {
      allowed: true;
      utcDate: string;
      costCentiNeurons: number;
      globalUsedCentiNeurons: number;
      userUsedCentiNeurons: number;
    }
  | {
      allowed: false;
      reason: ImageQuotaDenyReason;
      utcDate: string;
      costCentiNeurons: number;
    };

export function utcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function tileCount(width: number, height: number): number {
  return Math.ceil(Math.max(1, width) / TILE_SIZE) * Math.ceil(Math.max(1, height) / TILE_SIZE);
}

/** Cloudflare pricing: FLUX.2 Klein 4B output is 104.20 neurons per MP, with a 1 MP minimum. */
export const OUTPUT_NEURONS_PER_MP_CENTI = 10_420;
export const MP_PIXELS = 1024 * 1024;

export function estimateImageCentiNeurons(input: {
  outputWidth: number;
  outputHeight: number;
  inputImage?: { width: number; height: number };
}): number {
  const pixels = Math.max(1, input.outputWidth) * Math.max(1, input.outputHeight);
  const outputCost = Math.ceil((OUTPUT_NEURONS_PER_MP_CENTI * Math.max(MP_PIXELS, pixels)) / MP_PIXELS);
  const inputCost = input.inputImage
    ? tileCount(input.inputImage.width, input.inputImage.height) * INPUT_NEURONS_PER_TILE_CENTI
    : 0;
  return outputCost + inputCost;
}

export function quotaErrorMessage(reason: ImageQuotaDenyReason): string {
  if (reason === "user_cap") {
    return "วันนี้ใช้โควตาสร้าง/แก้รูปฟรีครบแล้วครับ โควตาจะรีเซ็ตใหม่ตอน 07:00 น. (00:00 UTC) แล้วลองใหม่ได้ครับ";
  }
  if (reason === "global_cap") {
    return "วันนี้โควตาสร้าง/แก้รูปฟรีของระบบครบแล้วครับ เพื่อป้องกันค่าใช้จ่าย ระบบจะเปิดใช้อีกครั้งตอน 07:00 น. (00:00 UTC) ครับ";
  }
  return "ตอนนี้ตรวจสอบโควตาสร้าง/แก้รูปฟรีไม่ได้ครับ เพื่อป้องกันค่าใช้จ่าย ระบบจึงระงับการสร้างรูปชั่วคราว ลองใหม่ภายหลังครับ";
}

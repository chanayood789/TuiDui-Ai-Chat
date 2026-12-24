import sharp from "sharp";

/**
 * Puts unchanged parts of the original photo back into an edit, at the original's own resolution.
 *
 * The model only sees a reference smaller than 512x512, so its output is softer than the photo the
 * user sent. For local edits (an object replaced or added) most of the picture did not change, so
 * those areas can come from the original:
 *  1. align the model output to the original (uniform scale + shift) by normalised cross-correlation;
 *  2. build a "changed" mask from the blurred colour difference at low resolution;
 *  3. where nothing changed, use the original; where it changed, use the aligned model output,
 *     upscaled, with a soft transition.
 * Whenever alignment is weak, almost nothing changed, or too much changed (style, lighting,
 * background-wide edits), nothing is blended and the caller keeps the model output as before.
 */

export const RESTORE_ANALYSIS_WIDTH = 384;
export const RESTORE_MASK_WIDTH = 512;
export const RESTORE_MIN_ALIGN_SCORE = 0.8;
export const RESTORE_MAX_CHANGED_FRACTION = 0.45;
export const RESTORE_MIN_CHANGED_FRACTION = 0.002;
export const RESTORE_DIFF_THRESHOLD = 14;
export const RESTORE_SCALE_MIN = 0.9;
export const RESTORE_SCALE_MAX = 1.1;
export const RESTORE_SCALE_STEP = 0.005;
/** Skip when the original has no more detail to give than the model output. */
export const RESTORE_MIN_UPSCALE = 1.15;
/** Largest restored output, to bound memory and LINE's 10 MB original limit. */
export const RESTORE_MAX_PIXELS = 12_000_000;
export const RESTORE_MAX_SIDE = 4096;
export const RESTORE_JPEG_QUALITY = 95;

export interface RestoreResult {
  bytes: Uint8Array;
  mimeType: string;
  applied: boolean;
  reason: string;
  width?: number;
  height?: number;
  alignScore?: number;
  changedFraction?: number;
  globalResidual?: number;
  ms: number;
}

interface Gray {
  data: Float64Array;
  width: number;
  height: number;
}

async function graySmall(bytes: Uint8Array, width: number, height?: number): Promise<Gray> {
  const pipeline = sharp(bytes, { failOn: "error" })
    .rotate()
    .resize(height ? { width, height, fit: "fill" } : { width })
    .grayscale()
    .blur(1.0);
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  const out = new Float64Array(info.width * info.height);
  const channels = info.channels;
  for (let i = 0, p = 0; i < out.length; i += 1, p += channels) out[i] = data[p]!;
  return { data: out, width: info.width, height: info.height };
}

/** Normalised cross-correlation of template t at every position inside image a ("valid" region). */
function nccValid(a: Gray, t: Gray): { scores: Float64Array; width: number; height: number } {
  const outW = a.width - t.width + 1;
  const outH = a.height - t.height + 1;
  if (outW <= 0 || outH <= 0) return { scores: new Float64Array(0), width: 0, height: 0 };
  const scores = new Float64Array(outW * outH);
  const W = a.width;
  const integral = new Float64Array((W + 1) * (a.height + 1));
  const integralSq = new Float64Array((W + 1) * (a.height + 1));
  for (let y = 0; y < a.height; y += 1) {
    let row = 0;
    let rowSq = 0;
    for (let x = 0; x < W; x += 1) {
      const v = a.data[y * W + x]!;
      row += v;
      rowSq += v * v;
      integral[(y + 1) * (W + 1) + x + 1] = integral[y * (W + 1) + x + 1]! + row;
      integralSq[(y + 1) * (W + 1) + x + 1] = integralSq[y * (W + 1) + x + 1]! + rowSq;
    }
  }
  const box = (ii: Float64Array, x: number, y: number) =>
    ii[(y + t.height) * (W + 1) + x + t.width]! - ii[y * (W + 1) + x + t.width]!
    - ii[(y + t.height) * (W + 1) + x]! + ii[y * (W + 1) + x]!;
  let tMean = 0;
  for (let i = 0; i < t.data.length; i += 1) tMean += t.data[i]!;
  tMean /= t.data.length;
  const tz = new Float64Array(t.data.length);
  let tVar = 0;
  for (let i = 0; i < t.data.length; i += 1) {
    tz[i] = t.data[i]! - tMean;
    tVar += tz[i]! * tz[i]!;
  }
  const tNorm = Math.sqrt(tVar);
  const n = t.data.length;
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      let dot = 0;
      for (let ty = 0; ty < t.height; ty += 1) {
        let aRow = (y + ty) * W + x;
        let tRow = ty * t.width;
        for (let tx = 0; tx < t.width; tx += 1, aRow += 1, tRow += 1) dot += a.data[aRow]! * tz[tRow]!;
      }
      const sum = box(integral, x, y);
      const variance = box(integralSq, x, y) - (sum * sum) / n;
      const denom = Math.sqrt(Math.max(variance, 1e-9)) * tNorm;
      scores[y * outW + x] = denom > 0 ? dot / denom : 0;
    }
  }
  return { scores, width: outW, height: outH };
}

export interface Alignment {
  /** Size of the output relative to the original (1 = same framing). */
  scale: number;
  /** Where the output's top-left corner lands, in analysis pixels of the original. */
  dx: number;
  dy: number;
  score: number;
  analysisWidth: number;
}

export async function alignOutputToOriginal(original: Uint8Array, output: Uint8Array): Promise<Alignment> {
  const W = RESTORE_ANALYSIS_WIDTH;
  const A = await graySmall(original, W);
  const evaluate = async (a: Gray, s: number) => {
    const tw = Math.round(a.width * s);
    const th = Math.round(a.height * s);
    if (tw < 24 || th < 24) return null;
    const B = await graySmall(output, tw, th);
    let best = { score: -1, dx: 0, dy: 0 };
    const scan = (m: { scores: Float64Array; width: number; height: number }, sign: number) => {
      for (let y = 0; y < m.height; y += 1) {
        for (let x = 0; x < m.width; x += 1) {
          const dx = sign * x;
          const dy = sign * y;
          
          const v = m.scores[y * m.width + x]!;
          if (v > best.score) best = { score: v, dx, dy };
        }
      }
    };
    if (s <= 1) scan(nccValid(a, B), 1);
    else scan(nccValid(B, a), -1);
    return best.score < 0 ? null : best;
  };

  // Coarse pass at half resolution, scale step 0.01.
  const Ac = await graySmall(original, Math.round(W / 2));
  let coarse = { scale: 1, score: -1 };
  for (let s = RESTORE_SCALE_MIN; s <= RESTORE_SCALE_MAX + 1e-9; s += 0.01) {
    const r = await evaluate(Ac, s);
    if (r && r.score > coarse.score) coarse = { scale: s, score: r.score };
  }
  // Fine pass at full analysis resolution around the coarse scale; restrict shifts to near the coarse match.
  let best: Alignment = { scale: 1, dx: 0, dy: 0, score: -1, analysisWidth: W };
  for (let s = coarse.scale - 0.01; s <= coarse.scale + 0.0101; s += RESTORE_SCALE_STEP) {
    if (s < RESTORE_SCALE_MIN - 1e-9 || s > RESTORE_SCALE_MAX + 1e-9) continue;
    const r = await evaluate(A, Math.round(s * 1000) / 1000);
    if (r && r.score > best.score) best = { scale: Math.round(s * 1000) / 1000, dx: r.dx, dy: r.dy, score: r.score, analysisWidth: W };
  }
  return best;
}

function boxBlurGray(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let n = 0;
      for (let k = -r; k <= r; k += 1) {
        const xx = x + k;
        if (xx < 0 || xx >= w) continue;
        sum += src[y * w + xx]!;
        n += 1;
      }
      tmp[y * w + x] = sum / n;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let n = 0;
      for (let k = -r; k <= r; k += 1) {
        const yy = y + k;
        if (yy < 0 || yy >= h) continue;
        sum += tmp[yy * w + x]!;
        n += 1;
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

function morph(mask: Uint8Array, w: number, h: number, r: number, mode: "dilate" | "erode"): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let v = mode === "dilate" ? 0 : 1;
      for (let dy = -r; dy <= r; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const m = mask[yy * w + xx]!;
          if (mode === "dilate" ? m : !m) {
            v = mode === "dilate" ? 1 : 0;
          }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

function median(values: Float64Array): number {
  const sorted = Float64Array.from(values).sort();
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export const RESTORE_GLOBAL_WIDTH = 256;
/** Below this median per-pixel difference (after allowing a global colour grade) the output is treated as a global edit. */
export const RESTORE_MIN_GLOBAL_RESIDUAL = 4.2;

/**
 * Median per-pixel colour difference between original and output at low resolution, after fitting a
 * per-channel linear colour grade (gain + offset) from the original to the output. Local edits leave a
 * large median-free residual in part of the frame, but the median stays well above zero; global edits
 * that keep the structure (lighting, colour grade, filters, blur) are explained by the grade and give a
 * small residual. Returns null when it cannot be computed.
 */
export async function globalStructureResidual(original: Uint8Array, output: Uint8Array): Promise<number | null> {
  try {
    const load = async (b: Uint8Array) => {
      const { data, info } = await sharp(b, { failOn: "error" }).rotate().resize(RESTORE_GLOBAL_WIDTH).removeAlpha().toColourspace("srgb").blur(1.5).raw().toBuffer({ resolveWithObject: true });
      return { data, n: info.width * info.height };
    };
    const A = await load(original);
    const B = await load(output);
    if (A.n !== B.n || !A.n) return null;
    const k = [0, 0, 0];
    const off = [0, 0, 0];
    for (let c = 0; c < 3; c += 1) {
      let sa = 0, sb = 0, saa = 0, sab = 0;
      for (let i = 0; i < A.n; i += 1) {
        const a = A.data[i * 3 + c]!;
        const b = B.data[i * 3 + c]!;
        sa += a; sb += b; saa += a * a; sab += a * b;
      }
      const va = saa / A.n - (sa / A.n) ** 2;
      k[c] = va > 1e-6 ? (sab / A.n - (sa / A.n) * (sb / A.n)) / va : 1;
      off[c] = sb / A.n - k[c]! * (sa / A.n);
    }
    const res: number[] = [];
    for (let i = 0; i < A.n; i += 1) {
      let f = 0;
      for (let c = 0; c < 3; c += 1) f += Math.abs(B.data[i * 3 + c]! - k[c]! * A.data[i * 3 + c]! - off[c]!);
      res.push(f / 3);
    }
    res.sort((x, y) => x - y);
    return res[Math.floor(res.length / 2)]!;
  } catch {
    return null;
  }
}

async function rgbRaw(pipeline: ReturnType<typeof sharp>): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await pipeline.removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export async function restoreOriginalDetail(
  originalBytes: Uint8Array,
  outputBytes: Uint8Array,
  outputMime: string,
): Promise<RestoreResult> {
  const start = Date.now();
  const keep = (reason: string, extra: Partial<RestoreResult> = {}): RestoreResult => ({
    bytes: outputBytes,
    mimeType: outputMime,
    applied: false,
    reason,
    ms: Date.now() - start,
    ...extra,
  });
  try {
    const om = await sharp(originalBytes, { failOn: "error", limitInputPixels: 25_000_000 }).rotate().metadata();
    const gm = await sharp(outputBytes, { failOn: "error" }).metadata();
    // rotate() swaps dimensions for EXIF orientations 5-8.
    let OW = om.width ?? 0;
    let OH = om.height ?? 0;
    if ((om.orientation ?? 1) >= 5) [OW, OH] = [OH, OW];
    const GW = gm.width ?? 0;
    const GH = gm.height ?? 0;
    if (!OW || !OH || !GW || !GH) return keep("unreadable");
    if (Math.abs(Math.log(OW / OH / (GW / GH))) > Math.log(1.03)) return keep("ratio differs");

    let TW = OW;
    let TH = OH;
    const shrink = Math.min(1, Math.sqrt(RESTORE_MAX_PIXELS / (OW * OH)), RESTORE_MAX_SIDE / Math.max(OW, OH));
    if (shrink < 1) {
      TW = Math.round(OW * shrink);
      TH = Math.round(OH * shrink);
    }
    if (TW < GW * RESTORE_MIN_UPSCALE) return keep("original not larger than output");

    const residual = await globalStructureResidual(originalBytes, outputBytes);
    if (residual === null || residual < RESTORE_MIN_GLOBAL_RESIDUAL) return keep("looks like a global edit (style, lighting or blur)", { globalResidual: residual ?? undefined });

    const align = await alignOutputToOriginal(originalBytes, outputBytes);
    if (align.score < RESTORE_MIN_ALIGN_SCORE) return keep("alignment not reliable", { alignScore: align.score });

    const base = sharp(originalBytes, { failOn: "error" }).rotate().resize(TW, TH, { fit: "fill", kernel: "lanczos3" });
    const B = await rgbRaw(base.clone());

    const k = TW / align.analysisWidth;
    const owT = Math.max(1, Math.round(align.scale * align.analysisWidth * k));
    const ohT = Math.max(1, Math.round((owT * GH) / GW));
    const px = Math.round(align.dx * k);
    const py = Math.round(align.dy * k);
    const warped = await sharp(outputBytes, { failOn: "error" })
      .resize(owT, ohT, { fit: "fill", kernel: "lanczos3" })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer();

    // Place the aligned output on a canvas the size of the target; remember which pixels it covers.
    const C = Buffer.alloc(TW * TH * 3);
    const V = new Uint8Array(TW * TH);
    for (let y = 0; y < ohT; y += 1) {
      const ty = py + y;
      if (ty < 0 || ty >= TH) continue;
      for (let x = 0; x < owT; x += 1) {
        const tx = px + x;
        if (tx < 0 || tx >= TW) continue;
        const src = (y * owT + x) * 3;
        const dst = (ty * TW + tx) * 3;
        C[dst] = warped[src]!;
        C[dst + 1] = warped[src + 1]!;
        C[dst + 2] = warped[src + 2]!;
        V[ty * TW + tx] = 1;
      }
    }

    // Change mask at low resolution.
    const ww = Math.min(RESTORE_MASK_WIDTH, TW);
    const wh = Math.max(1, Math.round((TH * ww) / TW));
    const Bw = await rgbRaw(base.clone().resize(ww, wh, { fit: "fill" }));
    const Cw = await rgbRaw(sharp(C, { raw: { width: TW, height: TH, channels: 3 } }).resize(ww, wh, { fit: "fill" }));
    const n = ww * wh;
    const offset = [0, 1, 2].map((c) => {
      const diffs = new Float64Array(n);
      for (let i = 0; i < n; i += 1) diffs[i] = Cw.data[i * 3 + c]! - Bw.data[i * 3 + c]!;
      return median(diffs);
    });
    const chanB = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const chanC = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        chanB[c]![i] = Bw.data[i * 3 + c]!;
        chanC[c]![i] = Cw.data[i * 3 + c]! - offset[c]!;
      }
    }
    const blurB = chanB.map((ch) => boxBlurGray(ch, ww, wh, 2));
    const blurC = chanC.map((ch) => boxBlurGray(ch, ww, wh, 2));
    let changed: Uint8Array = new Uint8Array(n);
    let changedCount = 0;
    for (let i = 0; i < n; i += 1) {
      const d = (Math.abs(blurC[0]![i]! - blurB[0]![i]!) + Math.abs(blurC[1]![i]! - blurB[1]![i]!) + Math.abs(blurC[2]![i]! - blurB[2]![i]!)) / 3;
      if (d > RESTORE_DIFF_THRESHOLD) {
        changed[i] = 1;
        changedCount += 1;
      }
    }
    const changedFraction = changedCount / n;
    if (changedFraction > RESTORE_MAX_CHANGED_FRACTION) return keep("too much of the image changed", { alignScore: align.score, changedFraction });
    if (changedFraction < RESTORE_MIN_CHANGED_FRACTION) return keep("no local change detected", { alignScore: align.score, changedFraction });

    changed = morph(changed, ww, wh, 3, "dilate");
    let keepOrig: Uint8Array = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) keepOrig[i] = changed[i] ? 0 : 1;
    keepOrig = morph(keepOrig, ww, wh, 2, "erode");

    const maskSmall = Buffer.alloc(n);
    for (let i = 0; i < n; i += 1) maskSmall[i] = keepOrig[i] ? 255 : 0;
    const sigma = Math.max(2, TW / 250);
    const maskFull = await sharp(maskSmall, { raw: { width: ww, height: wh, channels: 1 } })
      .resize(TW, TH, { fit: "fill", kernel: "cubic" })
      .blur(sigma)
      .toColourspace("b-w")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const mc = maskFull.info.channels;

    const R = Buffer.alloc(TW * TH * 3);
    for (let i = 0; i < TW * TH; i += 1) {
      const m = V[i] ? maskFull.data[i * mc]! / 255 : 0;
      for (let c = 0; c < 3; c += 1) {
        const b = B.data[i * 3 + c]!;
        const o = V[i] ? C[i * 3 + c]! : b;
        R[i * 3 + c] = Math.round(b * m + o * (1 - m));
      }
    }
    const encoded = await sharp(R, { raw: { width: TW, height: TH, channels: 3 } })
      .jpeg({ quality: RESTORE_JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
    return {
      bytes: new Uint8Array(encoded),
      mimeType: "image/jpeg",
      applied: true,
      reason: "restored",
      width: TW,
      height: TH,
      alignScore: align.score,
      changedFraction,
      ms: Date.now() - start,
    };
  } catch (error) {
    return keep("error: " + (error instanceof Error ? error.message : "unknown"));
  }
}

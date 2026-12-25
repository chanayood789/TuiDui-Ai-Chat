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
export const RESTORE_MASK_WIDTH = 1024;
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
  // Same as a direct window average that ignores samples outside the image, computed with running sums.
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x <= r && x < w; x += 1) sum += src[row + x]!;
    for (let x = 0; x < w; x += 1) {
      const n = Math.min(w - 1, x + r) - Math.max(0, x - r) + 1;
      tmp[row + x] = sum / n;
      const add = x + r + 1;
      const rem = x - r;
      if (add < w) sum += src[row + add]!;
      if (rem >= 0) sum -= src[row + rem]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = 0; y <= r && y < h; y += 1) sum += tmp[y * w + x]!;
    for (let y = 0; y < h; y += 1) {
      const n = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1;
      out[y * w + x] = sum / n;
      const add = y + r + 1;
      const rem = y - r;
      if (add < h) sum += tmp[add * w + x]!;
      if (rem >= 0) sum -= tmp[rem * w + x]!;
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

/** Separable square morphology on 0/1 masks (same result as `morph`, much faster). */
function morphSep(mask: Uint8Array, w: number, h: number, r: number, mode: "dilate" | "erode"): Uint8Array {
  if (r <= 0) return Uint8Array.from(mask);
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const want = mode === "dilate" ? 1 : 0;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let cnt = 0;
    for (let x = 0; x <= r && x < w; x += 1) if (mask[row + x] === want) cnt += 1;
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = cnt > 0 ? want : 1 - want;
      const add = x + r + 1;
      const rem = x - r;
      if (add < w && mask[row + add] === want) cnt += 1;
      if (rem >= 0 && mask[row + rem] === want) cnt -= 1;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let cnt = 0;
    for (let y = 0; y <= r && y < h; y += 1) if (tmp[y * w + x] === want) cnt += 1;
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = cnt > 0 ? want : 1 - want;
      const add = y + r + 1;
      const rem = y - r;
      if (add < h && tmp[add * w + x] === want) cnt += 1;
      if (rem >= 0 && tmp[rem * w + x] === want) cnt -= 1;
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


export const RESTORE_OPEN_RADIUS = 3;
export const RESTORE_MIN_COMPONENT_FRACTION = 0.02;

/** Connected components (8-connectivity). Returns labels and sizes (index 0 unused). */
function labelComponents(mask: Uint8Array, w: number, h: number, value: number): { lab: Int32Array; sizes: number[] } {
  const lab = new Int32Array(w * h);
  const sizes = [0];
  const stack = new Int32Array(w * h);
  let n = 0;
  for (let s = 0; s < w * h; s += 1) {
    if (mask[s] !== value || lab[s]) continue;
    n += 1;
    let sp = 0;
    stack[sp++] = s;
    lab[s] = n;
    let size = 0;
    while (sp > 0) {
      const p = stack[--sp]!;
      size += 1;
      const y = Math.floor(p / w);
      const x = p - y * w;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] === value && !lab[q]) {
            lab[q] = n;
            stack[sp++] = q;
          }
        }
      }
    }
    sizes.push(size);
  }
  return { lab, sizes };
}

function keepLargeComponents(mask: Uint8Array, w: number, h: number, frac: number): Uint8Array {
  const { lab, sizes } = labelComponents(mask, w, h, 1);
  let big = 0;
  for (let i = 1; i < sizes.length; i += 1) big = Math.max(big, sizes[i]!);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const l = lab[i]!;
    if (l && sizes[l]! >= Math.max(12, frac * big)) out[i] = 1;
  }
  return out;
}


export const RESTORE_STRONG_DIFF_THRESHOLD = 32;
export const RESTORE_EDIT_REACH = 2;
/** Largest neck-cut radius, in mask pixels at 1024 px wide. */
export const RESTORE_NECK_MAX = 18;
/** Keep cutting necks only while the surviving core still holds this share of the edit's strong change. */
export const RESTORE_NECK_KEEP_STRONG = 0.55;
/** Extra reach past the neck radius, to restore the edit's own boundary after the cut. */
export const RESTORE_NECK_EXTRA = 4;
/** How far, in mask pixels at width 1024, to grow the kept edit back through opened changed pixels. */
export const RESTORE_EDIT_RECOVER = 40;
/** Closing radius, in mask pixels at width 1024, of the strong core that forms the edited object envelope. */
export const RESTORE_ENVELOPE_RADIUS = 16;

function strongScores(lab: Int32Array, sizes: number[], strong: Uint8Array): Float64Array {
  const score = new Float64Array(sizes.length);
  for (let i = 0; i < lab.length; i += 1) {
    if (!strong[i]) continue;
    const l = lab[i]!;
    if (l) score[l] = score[l]! + 1;
  }
  return score;
}

function argmaxScore(score: Float64Array): number {
  let main = 0;
  for (let l = 1; l < score.length; l += 1) if (score[l]! > score[main]!) main = l;
  return main;
}

/**
 * Keep the changed region that belongs to the real edit.
 * Start from the changed component holding most of the strong change, plus components that touch it.
 * Then, while the edit itself is thick enough to survive, cut thin bridges (necks) that join it to
 * redrawn neighbours such as nearby objects, and keep only what stays attached to the edit's core.
 * Small or detached changed islands go back to the original.
 */
function keepEditRegion(
  mask: Uint8Array,
  strong: Uint8Array,
  w: number,
  h: number,
  reach: number,
  openRadius: number,
  scaleM: number,
): { mask: Uint8Array; keptStrong: number; totalStrong: number } {
  const n = w * h;
  const { lab, sizes } = labelComponents(mask, w, h, 1);
  const score = strongScores(lab, sizes, strong);
  let totalStrong = 0;
  for (let i = 0; i < n; i += 1) if (strong[i]) totalStrong += 1;
  const main = argmaxScore(score);
  const out = new Uint8Array(n);
  if (!main) return { mask: out, keptStrong: 0, totalStrong };
  const seed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (lab[i] === main) seed[i] = 1;
  const near = reach > 0 ? morphSep(seed, w, h, reach, "dilate") : seed;
  const keep = new Uint8Array(sizes.length);
  keep[main] = 1;
  for (let i = 0; i < n; i += 1) {
    const l = lab[i]!;
    if (l && near[i]) keep[l] = 1;
  }
  let connected: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const l = lab[i]!;
    if (l && keep[l]) connected[i] = 1;
  }

  const ref = score[main]!;
  const maxR = Math.max(openRadius + 1, Math.round(RESTORE_NECK_MAX * scaleM));
  let bestR = openRadius;
  let bestCore: Uint8Array | null = null;
  for (let R = openRadius + 2; R <= maxR; R += 2) {
    const eroded = morphSep(mask, w, h, R, "erode");
    const parts = labelComponents(eroded, w, h, 1);
    const sc = strongScores(parts.lab, parts.sizes, strong);
    const m = argmaxScore(sc);
    if (!m || sc[m]! < RESTORE_NECK_KEEP_STRONG * ref) break;
    bestR = R;
    const core = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (parts.lab[i] === m) core[i] = 1;
    bestCore = core;
  }

  let chosen = connected;
  if (bestCore && bestR > openRadius) {
    const extra = Math.max(1, Math.round(RESTORE_NECK_EXTRA * scaleM));
    const grown = morphSep(bestCore, w, h, bestR + extra, "dilate");
    const cand = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) cand[i] = grown[i] && mask[i] ? 1 : 0;
    const parts = labelComponents(cand, w, h, 1);
    const touch = new Uint8Array(parts.sizes.length);
    for (let i = 0; i < n; i += 1) if (bestCore[i] && parts.lab[i]) touch[parts.lab[i]!] = 1;
    const cut = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const l = parts.lab[i]!;
      if (l && touch[l] && connected[i]) cut[i] = 1;
    }
    chosen = cut;
  }

  let keptStrong = 0;
  for (let i = 0; i < n; i += 1) {
    if (chosen[i]) out[i] = 1;
    if (chosen[i] && strong[i]) keptStrong += 1;
  }
  return { mask: out, keptStrong, totalStrong };
}

/** Fill background holes enclosed by the mask (not reaching the frame border or uncovered area). */
function fillSmallHoles(mask: Uint8Array, valid: Uint8Array, w: number, h: number, maxFrac: number): Uint8Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) inv[i] = mask[i] ? 0 : 1;
  const { lab, sizes } = labelComponents(inv, w, h, 1);
  const border = new Set<number>();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (inv[i] && (y === 0 || x === 0 || y === h - 1 || x === w - 1 || !valid[i])) border.add(lab[i]!);
    }
  }
  const out = Uint8Array.from(mask);
  for (let i = 0; i < w * h; i += 1) {
    const l = lab[i]!;
    if (l && !border.has(l) && sizes[l]! < maxFrac * w * h) out[i] = 1;
  }
  return out;
}

async function nearestUp(small: Uint8Array, sw: number, sh: number, W: number, H: number): Promise<Uint8Array> {
  const { data, info } = await sharp(small, { raw: { width: sw, height: sh, channels: 1 } })
    .resize(W, H, { fit: "fill", kernel: "nearest" })
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) out[i] = data[i * info.channels]! > 127 ? 1 : 0;
  return out;
}

function boxF(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r <= 0) return Float32Array.from(src);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let x = -r; x <= r; x += 1) sum += src[y * w + Math.min(w - 1, Math.max(0, x))]!;
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / (2 * r + 1);
      sum += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = -r; y <= r; y += 1) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!;
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / (2 * r + 1);
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

/** Low-frequency tone/colour correction for the model image, computed at reduced resolution. */
function localToneCorrection(
  B: Buffer, C: Buffer, V: Uint8Array, origZoneSmall: Uint8Array, ww: number, wh: number, TW: number, TH: number,
): { low: Float32Array[]; cw: number; ch: number; f: number } {
  const f = Math.max(1, Math.round(TW / 900));
  const cw = Math.ceil(TW / f);
  const ch = Math.ceil(TH / f);
  const Ol = [new Float32Array(cw * ch), new Float32Array(cw * ch), new Float32Array(cw * ch)];
  const Cl = [new Float32Array(cw * ch), new Float32Array(cw * ch), new Float32Array(cw * ch)];
  const wt = new Float32Array(cw * ch);
  const cnt = new Float32Array(cw * ch);
  for (let y = 0; y < TH; y += 1) {
    const cy = Math.floor(y / f);
    const my = Math.min(wh - 1, Math.floor((y * wh) / TH));
    for (let x = 0; x < TW; x += 1) {
      const cx = Math.floor(x / f);
      const ci = cy * cw + cx;
      const i = y * TW + x;
      for (let c = 0; c < 3; c += 1) {
        Ol[c]![ci]! += B[i * 3 + c]!;
        Cl[c]![ci]! += C[i * 3 + c]!;
      }
      cnt[ci]! += 1;
      const mx = Math.min(ww - 1, Math.floor((x * ww) / TW));
      if (origZoneSmall[my * ww + mx] && V[i]) wt[ci]! += 1;
    }
  }
  for (let i = 0; i < cw * ch; i += 1) {
    const k = Math.max(1, cnt[i]!);
    for (let c = 0; c < 3; c += 1) {
      Ol[c]![i]! /= k;
      Cl[c]![i]! /= k;
    }
    wt[i]! /= k;
  }
  const rb = Math.max(1, Math.round(6 / f));
  const diff = [0, 1, 2].map((c) => {
    const a = boxF(Ol[c]!, cw, ch, rb);
    const b = boxF(Cl[c]!, cw, ch, rb);
    const d = new Float32Array(cw * ch);
    for (let i = 0; i < cw * ch; i += 1) d[i] = a[i]! - b[i]!;
    return d;
  });
  let rr = Math.max(2, Math.round(12 / f));
  let v = diff.map((d) => {
    const o = new Float32Array(cw * ch);
    for (let i = 0; i < cw * ch; i += 1) o[i] = d[i]! * wt[i]!;
    return o;
  });
  let wcur = Float32Array.from(wt);
  let outV: Float32Array[] = v;
  let outW: Float32Array = wcur;
  for (let it = 0; it < 4; it += 1) {
    const bv: Float32Array[] = v.map((vc) => boxF(vc, cw, ch, rr));
    outV = bv;
    const bw: Float32Array = boxF(wcur, cw, ch, rr);
    outW = bw;
    v = outV.map((ov, c) => {
      const o = new Float32Array(cw * ch);
      for (let i = 0; i < cw * ch; i += 1) o[i] = outW[i]! > 1e-6 ? ov[i]! : v[c]![i]!;
      return o;
    });
    const nw = new Float32Array(cw * ch);
    for (let i = 0; i < cw * ch; i += 1) nw[i] = outW[i]! > 1e-6 ? outW[i]! : wcur[i]!;
    wcur = nw;
    rr *= 2;
  }
  const rs = Math.max(1, Math.round(8 / f));
  const corrLow = outV.map((ov) => {
    const o = new Float32Array(cw * ch);
    for (let i = 0; i < cw * ch; i += 1) o[i] = ov[i]! / Math.max(outW[i]!, 1e-6);
    return boxF(o, cw, ch, rs);
  });
  return { low: corrLow as Float32Array[], cw, ch, f };
}

/**
 * Weight for the tone correction: 1 outside the changed area and at its boundary, fading to 0 deep
 * inside the edit, so the edited object keeps the model's own colour while the model background
 * around it still meets the original at the same tone.
 */
function toneFadeWeight(changed: Uint8Array, ww: number, wh: number, fadePx: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(ww * wh);
  for (let i = 0; i < ww * wh; i += 1) d[i] = changed[i] ? INF : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= ww || y >= wh ? 0 : d[y * ww + x]!);
  for (let y = 0; y < wh; y += 1) for (let x = 0; x < ww; x += 1) {
    const i = y * ww + x;
    if (d[i] === 0) continue;
    d[i] = Math.min(d[i]!, at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
  }
  for (let y = wh - 1; y >= 0; y -= 1) for (let x = ww - 1; x >= 0; x -= 1) {
    const i = y * ww + x;
    if (d[i] === 0) continue;
    d[i] = Math.min(d[i]!, at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
  }
  const w = new Float32Array(ww * wh);
  for (let i = 0; i < ww * wh; i += 1) {
    const t = Math.min(1, d[i]! / fadePx);
    w[i] = 1 - t * t * (3 - 2 * t);
  }
  return w;
}

function medianOfSample(vals: Float32Array): number {
  const arr = Float64Array.from(vals).sort();
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid]! : (arr[mid - 1]! + arr[mid]!) / 2;
}

/**
 * Grain level (robust sigma of the high-pass residual) of original and model in confidently unchanged
 * areas, measured on a subsample of pixels; returns the noise sigma to add to the model.
 */
function grainToAdd(
  B: Buffer, C: Buffer, V: Uint8Array, origZoneSmall: Uint8Array, ww: number, wh: number, TW: number, TH: number,
): [number, number, number] {
  const step = Math.max(1, Math.round(Math.sqrt((TW * TH) / 400_000)));
  const add: number[] = [];
  const lum = (src: Buffer, i: number) => (src[i * 3]! + src[i * 3 + 1]! + src[i * 3 + 2]!) / 3;
  const samples: Float32Array[] = [];
  for (const src of [B, C]) {
    const vals: number[] = [];
    for (let y = 1; y < TH - 1; y += step) {
      const my = Math.min(wh - 1, Math.floor((y * wh) / TH));
      for (let x = 1; x < TW - 1; x += step) {
        const i = y * TW + x;
        const mx = Math.min(ww - 1, Math.floor((x * ww) / TW));
        if (!origZoneSmall[my * ww + mx] || !V[i]) continue;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += lum(src, i + dy * TW + dx);
        vals.push(lum(src, i) - sum / 9);
      }
    }
    samples.push(Float32Array.from(vals));
  }
  const sigma = samples.map((v) => {
    if (v.length < 100) return 0;
    const med = medianOfSample(v);
    const dev = new Float32Array(v.length);
    for (let i = 0; i < v.length; i += 1) dev[i] = Math.abs(v[i]! - med);
    return 1.4826 * medianOfSample(dev);
  });
  // Same estimate for all channels (the residual is measured on luminance).
  const s = Math.sqrt(Math.max(0, sigma[0]! ** 2 - sigma[1]! ** 2));
  void add;
  return [s, s, s];
}

function makeNoise(N: number, sigma: number): Float32Array {
  let seed = 0x9e3779b9;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Sum of four uniforms, close to gaussian with sigma 1.
  const base = new Float32Array(N);
  if (sigma > 0.05) {
    for (let i = 0; i < N; i += 1) base[i] = (rand() + rand() + rand() + rand() - 2) * 1.7320508;
  }
  return base;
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

    // Change mask at low resolution (about 1024 px wide, so thin outlines can be told from real changes).
    const ww = Math.min(RESTORE_MASK_WIDTH, TW);
    const wh = Math.max(1, Math.round((TH * ww) / TW));
    const scaleM = ww / 1024;
    const rad = (r: number) => Math.max(1, Math.round(r * scaleM));
    const Bw = await rgbRaw(base.clone().resize(ww, wh, { fit: "fill" }));
    const Cw = await rgbRaw(sharp(C, { raw: { width: TW, height: TH, channels: 3 } }).resize(ww, wh, { fit: "fill" }));
    const Vw = await sharp(V, { raw: { width: TW, height: TH, channels: 1 } }).resize(ww, wh, { fit: "fill", kernel: "nearest" }).toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
    const n = ww * wh;
    const Vm = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) Vm[i] = Vw.data[i * Vw.info.channels]! > 0 ? 1 : 0;
    const offset = [0, 1, 2].map((c) => {
      const diffs: number[] = [];
      for (let i = 0; i < n; i += 1) if (Vm[i]) diffs.push(Cw.data[i * 3 + c]! - Bw.data[i * 3 + c]!);
      return diffs.length ? median(Float64Array.from(diffs)) : 0;
    });
    const chanB = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const chanC = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        chanB[c]![i] = Bw.data[i * 3 + c]!;
        chanC[c]![i] = Cw.data[i * 3 + c]! - offset[c]!;
      }
    }
    const blurB = chanB.map((ch) => boxBlurGray(ch, ww, wh, rad(2)));
    const blurC = chanC.map((ch) => boxBlurGray(ch, ww, wh, rad(2)));
    let changed: Uint8Array = new Uint8Array(n);
    const strong = new Uint8Array(n);
    let changedCount = 0;
    for (let i = 0; i < n; i += 1) {
      const d = (Math.abs(blurC[0]![i]! - blurB[0]![i]!) + Math.abs(blurC[1]![i]! - blurB[1]![i]!) + Math.abs(blurC[2]![i]! - blurB[2]![i]!)) / 3;
      if (d > RESTORE_DIFF_THRESHOLD && Vm[i]) {
        changed[i] = 1;
        changedCount += 1;
      }
      if (d > RESTORE_STRONG_DIFF_THRESHOLD && Vm[i]) strong[i] = 1;
    }
    const changedFraction = changedCount / n;
    if (changedFraction > RESTORE_MAX_CHANGED_FRACTION) return keep("too much of the image changed", { alignScore: align.score, changedFraction });
    if (changedFraction < RESTORE_MIN_CHANGED_FRACTION) return keep("no local change detected", { alignScore: align.score, changedFraction });

    // Close small gaps, treating the area the model output does not cover as changed.
    const outsideOrChanged = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) outsideOrChanged[i] = changed[i] || !Vm[i] ? 1 : 0;
    const closed = morphSep(morphSep(outsideOrChanged, ww, wh, rad(2), "dilate"), ww, wh, rad(2), "erode");
    for (let i = 0; i < n; i += 1) changed[i] = closed[i] && Vm[i] ? 1 : 0;
    // Opening: drop thin outlines (edges the model redrew or shifted slightly) and keep solid changed areas.
    changed = morphSep(morphSep(changed, ww, wh, rad(RESTORE_OPEN_RADIUS), "erode"), ww, wh, rad(RESTORE_OPEN_RADIUS), "dilate");
    // Keep only the region connected to the real edit; detached changed islands return to the original.
    const opened = Uint8Array.from(changed);
    const region = keepEditRegion(changed, strong, ww, wh, rad(RESTORE_EDIT_REACH), rad(RESTORE_OPEN_RADIUS), scaleM);
    changed = region.mask;
    // Neck cutting can drop parts of the edit that are joined only through a narrow changed bridge
    // (for example a cuff beside a hand). Grow the kept region back through the opened change mask,
    // but only a limited distance, so detached redrawn neighbours stay original.
    // Edit completeness beats keeping a sharp original fragment next to the edit.
    {
      const reach = Math.max(8, Math.round(RESTORE_EDIT_RECOVER * scaleM));
      let grown = Uint8Array.from(changed);
      for (let step = 0; step < reach; step += 1) {
        const dil = morphSep(grown, ww, wh, 1, "dilate");
        let added = 0;
        for (let i = 0; i < n; i += 1) {
          if (!grown[i] && dil[i] && opened[i]) {
            grown[i] = 1;
            added += 1;
          }
        }
        if (!added) break;
      }
      changed = grown;
    }
    // Close gaps inside the kept areas.
    changed = morphSep(morphSep(changed, ww, wh, rad(3), "dilate"), ww, wh, rad(3), "erode");
    for (let i = 0; i < n; i += 1) if (!Vm[i]) changed[i] = 0;
    changed = fillSmallHoles(changed, Vm, ww, wh, 0.01);
    // Weakly changed surroundings that stayed attached to the edit (a shadow, a reflection,
    // a blurred neighbour) go back to the original. Weak areas inside or touching the replaced
    // object stay model pixels: a larger closing of the strong core is that object's envelope.
    // Dark red shadow over black cloth is only a small colour difference, so it must not be
    // dropped just because it is not itself a strong change.
    const core = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) core[i] = changed[i] && strong[i] ? 1 : 0;
    const envelope = fillSmallHoles(
      morphSep(morphSep(core, ww, wh, rad(RESTORE_ENVELOPE_RADIUS), "dilate"), ww, wh, rad(RESTORE_ENVELOPE_RADIUS), "erode"),
      Vm,
      ww,
      wh,
      1,
    );
    const nearEnv = morphSep(envelope, ww, wh, rad(3), "dilate");
    for (let i = 0; i < n; i += 1) {
      changed[i] = Vm[i] && (envelope[i] || (changed[i] && nearEnv[i])) ? 1 : 0;
    }
    // Round the outline so square morphology corners do not show as patches.
    {
      const bytes = Buffer.alloc(n);
      for (let i = 0; i < n; i += 1) bytes[i] = changed[i]! * 255;
      const blurred = await sharp(bytes, { raw: { width: ww, height: wh, channels: 1 } })
        .blur(Math.max(0.8, 1.8 * scaleM))
        .toColourspace("b-w")
        .raw()
        .toBuffer();
      for (let i = 0; i < n; i += 1) changed[i] = Vm[i] && blurred[i]! >= 128 ? 1 : 0;
    }
    let keptCount = 0;
    for (let i = 0; i < n; i += 1) keptCount += changed[i]!;
    if (keptCount / n < RESTORE_MIN_CHANGED_FRACTION) return keep("no coherent local change detected", { alignScore: align.score, changedFraction });

    const modelZone = morphSep(changed, ww, wh, rad(4), "dilate");
    const farZone = morphSep(changed, ww, wh, rad(7), "dilate");
    const origZoneSmall = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) origZoneSmall[i] = !farZone[i] && Vm[i] ? 1 : 0;

    // Soft mask: 1 = original, 0 = model.
    const inv = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) inv[i] = modelZone[i] ? 0 : 255;
    const soft = await sharp(inv, { raw: { width: ww, height: wh, channels: 1 } })
      .resize(TW, TH, { fit: "fill", kernel: "cubic" })
      .toColourspace("b-w")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const sc = soft.info.channels;
    const N = TW * TH;
    const mask = new Float32Array(N);
    for (let i = 0; i < N; i += 1) {
      const m = soft.data[i * sc]! / 255;
      mask[i] = V[i] ? Math.min(1, Math.max(0, (m - 0.15) / 0.7)) : 1;
    }

    // Local tone match: low-frequency difference (original - model) estimated in confidently unchanged
    // areas and spread over the frame, so the model part meets the original at the same tone.
    const corr = localToneCorrection(B.data, C, V, origZoneSmall, ww, wh, TW, TH);
    const fadeSmall = toneFadeWeight(changed, ww, wh, Math.max(3, 14 * scaleM));
    // fadeSmall holds floats; sharp reads raw bytes, so quantise to 8-bit first.
    const fadeBytes = Buffer.alloc(fadeSmall.length);
    for (let i = 0; i < fadeSmall.length; i += 1) fadeBytes[i] = Math.round(Math.min(1, Math.max(0, fadeSmall[i]!)) * 255);
    const fadeBuf = await sharp(fadeBytes, { raw: { width: ww, height: wh, channels: 1 } })
      .resize(TW, TH, { fit: "fill", kernel: "linear" })
      .toColourspace("b-w")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const fc = fadeBuf.info.channels;

    // Grain match: the model output is almost grain-free; add noise so its areas have the original's grain.
    const grain = grainToAdd(B.data, C, V, origZoneSmall, ww, wh, TW, TH);
    const noise = makeNoise(N, grain[0]);

    const R = Buffer.alloc(N * 3);
    const { low, cw, ch, f } = corr;
    const xi0 = new Int32Array(TW);
    const xi1 = new Int32Array(TW);
    const xfx = new Float32Array(TW);
    for (let x = 0; x < TW; x += 1) {
      const gx = Math.min(cw - 1, Math.max(0, (x + 0.5) / f - 0.5));
      const x0 = Math.floor(gx);
      xi0[x] = x0;
      xi1[x] = Math.min(cw - 1, x0 + 1);
      xfx[x] = gx - x0;
    }
    const gs = grain[0];
    for (let y = 0; y < TH; y += 1) {
      const gy = Math.min(ch - 1, Math.max(0, (y + 0.5) / f - 0.5));
      const y0 = Math.floor(gy);
      const y1 = Math.min(ch - 1, y0 + 1);
      const fy = gy - y0;
      for (let x = 0; x < TW; x += 1) {
        const i = y * TW + x;
        const m = mask[i]!;
        const p = i * 3;
        if (!V[i] || m >= 1) {
          R[p] = B.data[p]!;
          R[p + 1] = B.data[p + 1]!;
          R[p + 2] = B.data[p + 2]!;
          continue;
        }
        const x0 = xi0[x]!;
        const x1 = xi1[x]!;
        const fx = xfx[x]!;
        const fw = fadeBuf.data[i * fc]! / 255;
        const nv = noise[i]! * gs;
        for (let c = 0; c < 3; c += 1) {
          const src = low[c]!;
          const ta = src[y0 * cw + x0]! * (1 - fx) + src[y0 * cw + x1]! * fx;
          const tb = src[y1 * cw + x0]! * (1 - fx) + src[y1 * cw + x1]! * fx;
          const cv = (ta * (1 - fy) + tb * fy) * fw;
          const o = B.data[p + c]!;
          const b = Math.min(255, Math.max(0, C[p + c]! + cv + nv));
          R[p + c] = m <= 0 ? Math.round(b) : Math.round(b * (1 - m) + o * m);
        }
      }
    }
    const encoded = await sharp(R, { raw: { width: TW, height: TH, channels: 3 } })
      .jpeg({ quality: RESTORE_JPEG_QUALITY, mozjpeg: true, trellisQuantisation: false })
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

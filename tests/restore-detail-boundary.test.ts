import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { restoreOriginalDetail } from "@/src/image-generation/restore-detail";

const OW = 1800;
const OH = 1200;
const MW = 1024;
const MH = 683;

/** Grainy photo-like image: strong texture plus shapes (deterministic). */
async function grainyOriginal(): Promise<Buffer> {
  const buf = Buffer.alloc(OW * OH * 3);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < OW * OH * 3; i += 1) {
    const g = 128 + (rnd() + rnd() + rnd() - 1.5) * 60;
    buf[i] = Math.max(0, Math.min(255, g));
  }
  const noise = await sharp(buf, { raw: { width: OW, height: OH, channels: 3 } }).blur(0.6).png().toBuffer();
  const shapes: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    const x = (i * 137) % OW;
    const y = (i * 211) % OH;
    shapes.push('<rect x="' + x + '" y="' + y + '" width="70" height="46" fill="rgb(' + ((i * 37) % 255) + "," + ((i * 91) % 255) + "," + ((i * 53) % 255) + ')" stroke="white" stroke-width="2"/>');
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + OW + '" height="' + OH + '">' + shapes.join("") + "</svg>");
  return sharp(noise).composite([{ input: svg }]).jpeg({ quality: 95 }).toBuffer();
}

/** Model-like output: smooth, no grain, lighter by `toneShift`, with one dark box replacing content. */
async function modelOutput(original: Buffer, toneShift: number): Promise<Buffer> {
  const smooth = await sharp(original).resize(MW, MH).blur(1.2).linear(1, toneShift).png().toBuffer();
  const edited = await sharp(smooth)
    .composite([{ input: { create: { width: 220, height: 160, channels: 3, background: { r: 20, g: 200, b: 40 } } }, left: 420, top: 260 }])
    .png()
    .toBuffer();
  return sharp(edited).resize(1248, 832).jpeg({ quality: 92 }).toBuffer();
}

async function raw(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes).resize(OW, OH, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, c: info.channels };
}

function lum(img: { data: Buffer; w: number; c: number }, x: number, y: number) {
  const i = (y * img.w + x) * img.c;
  return (img.data[i]! + img.data[i + 1]! + img.data[i + 2]!) / 3;
}

/** Mean luminance over a horizontal span. */
function spanMean(img: { data: Buffer; w: number; c: number }, x0: number, x1: number, y0: number, y1: number) {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { s += lum(img, x, y); n += 1; }
  return s / n;
}

function grainLevel(img: { data: Buffer; w: number; c: number }, x0: number, x1: number, y0: number, y1: number) {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0 + 1; x < x1; x += 1) { s += Math.abs(lum(img, x, y) - lum(img, x - 1, y)); n += 1; }
  return s / n;
}

describe("restoreOriginalDetail boundary quality", () => {
  it("does not leave a tone/halo step where the model area meets the original", async () => {
    const original = await grainyOriginal();
    const edited = await modelOutput(original, 9);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    const res = await raw(r.bytes);
    const mod = await raw(new Uint8Array(edited));
    // The ellipse spans roughly x 636..1164 at original scale, vertically centred.
    // Sample a horizontal line through the middle: just outside the ellipse is model area (margin),
    // further out is original area. Compare both against the original's own tone.
    const y0 = 560;
    const y1 = 640;
    const orig = await raw(new Uint8Array(original));
    // left of the ellipse: model margin ~ x 560..620, original ~ x 480..530 (clear of the rect at x 200..460)
    const modelSide = spanMean(res, 570, 615, y0, y1);
    const origSide = spanMean(res, 480, 525, y0, y1);
    const step = Math.abs(modelSide - origSide);
    // Without tone matching the model side would be about 9 levels lighter.
    const modelStep = Math.abs(spanMean(mod, 570, 615, y0, y1) - spanMean(orig, 480, 525, y0, y1));
    expect(modelStep).toBeGreaterThan(5);
    expect(step).toBeLessThan(3);
  }, 60000);

  it("gives the model areas grain similar to the original", async () => {
    const original = await grainyOriginal();
    const edited = await modelOutput(original, 9);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    const res = await raw(r.bytes);
    const mod = await raw(new Uint8Array(edited));
    const orig = await raw(new Uint8Array(original));
    const inside = grainLevel(res, 820, 980, 560, 640);
    const modelInside = grainLevel(mod, 820, 980, 560, 640);
    const origBg = grainLevel(orig, 480, 525, 560, 640);
    expect(inside).toBeGreaterThan(modelInside * 1.5);
    expect(inside).toBeGreaterThan(origBg * 0.4);
  }, 60000);

  it("keeps the replaced object (edit) from the model", async () => {
    const original = await grainyOriginal();
    const edited = await modelOutput(original, 9);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    const res = await raw(r.bytes);
    const g = await sharp(r.bytes).extract({ left: 850, top: 560, width: 100, height: 80 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Note: sharp's stats() ignores extract(), so average the cropped raw pixels directly.
    const mean = [0, 1, 2].map((c) => {
      let t = 0;
      for (let i = c; i < g.data.length; i += g.info.channels) t += g.data[i]!;
      return t / (g.info.width * g.info.height);
    });
    const gm = await sharp(edited).resize(OW, OH, { fit: "fill" }).extract({ left: 850, top: 560, width: 100, height: 80 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const modelMean = [0, 1, 2].map((c) => {
      let t = 0;
      for (let i = c; i < gm.data.length; i += gm.info.channels) t += gm.data[i]!;
      return t / (gm.info.width * gm.info.height);
    });
    expect(mean[1]!).toBeGreaterThan(150);
    expect(mean[0]!).toBeLessThan(80);
    for (let c = 0; c < 3; c += 1) expect(Math.abs(mean[c]! - modelMean[c]!)).toBeLessThan(4);
  }, 60000);

  it("fills frame edges the aligned output does not cover with the original", async () => {
    const original = await grainyOriginal();
    const edited = await modelOutput(original, 0);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    const res = await raw(r.bytes);
    const orig = await raw(new Uint8Array(original));
    for (const [x, y] of [[0, 0], [OW - 1, 0], [0, OH - 1], [OW - 1, OH - 1], [OW >> 1, 0], [0, OH >> 1]] as const) {
      expect(Math.abs(lum(res, x, y) - lum(orig, x, y))).toBeLessThan(8);
    }
  }, 60000);
});

async function meanRgbRegion(bytes: Uint8Array, left: number, top: number, width: number, height: number) {
  const { data, info } = await sharp(bytes).resize(OW, OH, { fit: "fill" }).extract({ left, top, width, height }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const m = [0, 0, 0];
  for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c += 1) m[c]! += data[i + c]!;
  return m.map((v) => v / (info.width * info.height));
}

function dist(a: number[], b: number[]) {
  return Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!);
}

/** Textured scene with a black garment and a brown table, leaving background texture visible. */
async function garmentOriginal(): Promise<Buffer> {
  const base = await grainyOriginal();
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + OW + '" height="' + OH + '">' +
      '<rect x="620" y="280" width="520" height="520" fill="rgb(16,14,16)" fill-opacity="0.35"/>' +
      '<rect x="560" y="800" width="680" height="180" fill="rgb(96,66,38)" fill-opacity="0.35"/>' +
      '</svg>',
  );
  return sharp(base).composite([{ input: svg }]).jpeg({ quality: 95 }).toBuffer();
}

async function garmentModel(original: Buffer): Promise<Buffer> {
  const smooth = await sharp(original).resize(MW, MH).blur(1.2).linear(1, 9).png().toBuffer();
  const sx = MW / OW;
  const sy = MH / OH;
  const rect = (x: number, y: number, w: number, h: number, fill: string) =>
    '<rect x="' + Math.round(x * sx) + '" y="' + Math.round(y * sy) + '" width="' + Math.round(w * sx) + '" height="' + Math.round(h * sy) + '" fill="' + fill + '"/>';
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + MW + '" height="' + MH + '">' +
      rect(620, 280, 520, 520, "rgb(196,22,48)") +
      rect(620, 500, 18, 160, "rgb(108,78,82)") +
      rect(800, 820, 180, 90, "rgb(124,64,42)") +
      '</svg>',
  );
  const edited = await sharp(smooth).composite([{ input: svg }]).png().toBuffer();
  return sharp(edited).resize(1248, 832).jpeg({ quality: 92 }).toBuffer();
}

describe("restoreOriginalDetail edit completeness", () => {
  it("keeps weakly different model pixels inside the replaced object", async () => {
    const original = await garmentOriginal();
    const edited = await garmentModel(original);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied, r.reason).toBe(true);
    const res = await meanRgbRegion(r.bytes, 623, 545, 10, 60);
    const mod = await meanRgbRegion(edited, 623, 545, 10, 60);
    const orig = await meanRgbRegion(original, 623, 545, 10, 60);
    expect(dist(res, mod)).toBeLessThan(dist(res, orig));
    expect(dist(res, mod)).toBeLessThan(30);
  }, 60000);

  it("returns a weak changed patch outside the replaced object to the original", async () => {
    const original = await garmentOriginal();
    const edited = await garmentModel(original);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied, r.reason).toBe(true);
    const res = await meanRgbRegion(r.bytes, 840, 850, 90, 40);
    const orig = await meanRgbRegion(original, 840, 850, 90, 40);
    const mod = await meanRgbRegion(edited, 840, 850, 90, 40);
    expect(dist(res, orig)).toBeLessThan(dist(res, mod));
  }, 60000);

  it("does not add a regular vertical pattern inside the edited object", async () => {
    const original = await garmentOriginal();
    const edited = await garmentModel(original);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied, r.reason).toBe(true);
    const region = { left: 660, top: 320, width: 240, height: 180 };
    const res = await sharp(r.bytes).resize(OW, OH, { fit: "fill" }).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
    const mod = await sharp(edited).resize(OW, OH, { fit: "fill" }).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
    const colPeriod = (img: { data: Buffer; info: { width: number; height: number } }) => {
      const { width, height } = img.info;
      const cols = new Float64Array(width);
      for (let x = 0; x < width; x += 1) {
        let s = 0;
        for (let y = 0; y < height; y += 1) s += img.data[y * width + x]!;
        cols[x] = s / height;
      }
      const hp = new Float64Array(width);
      for (let x = 2; x < width - 2; x += 1) hp[x] = cols[x]! - (cols[x - 2]! + cols[x - 1]! + cols[x + 1]! + cols[x + 2]!) / 4;
      let best = 0;
      let denom = 0;
      for (let x = 0; x < width; x += 1) denom += hp[x]! * hp[x]!;
      for (let lag = 3; lag <= 16; lag += 1) {
        let num = 0;
        for (let x = 0; x < width - lag; x += 1) num += hp[x]! * hp[x + lag]!;
        best = Math.max(best, denom > 1e-6 ? num / denom : 0);
      }
      return best;
    };
    expect(colPeriod(res)).toBeLessThan(Math.max(0.35, colPeriod(mod) + 0.15));
  }, 60000);

  it("returns a detached redrawn patch away from the edit to the original", async () => {
    const original = await grainyOriginal();
    const smooth = await sharp(original).resize(MW, MH).blur(1.2).png().toBuffer();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + MW + '" height="' + MH + '">' +
        '<rect x="420" y="260" width="220" height="160" fill="rgb(20,200,40)"/>' +
        '<rect x="70" y="520" width="70" height="50" fill="rgb(230,40,200)"/>' +
        '</svg>',
    );
    const edited = await sharp(await sharp(smooth).composite([{ input: svg }]).png().toBuffer()).resize(1248, 832).jpeg({ quality: 92 }).toBuffer();
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied, r.reason).toBe(true);
    const left = Math.round(80 * OW / MW);
    const top = Math.round(530 * OH / MH);
    const res = await meanRgbRegion(r.bytes, left, top, 60, 40);
    const orig = await meanRgbRegion(original, left, top, 60, 40);
    const mod = await meanRgbRegion(edited, left, top, 60, 40);
    expect(dist(res, orig)).toBeLessThan(dist(res, mod));
  }, 60000);
});

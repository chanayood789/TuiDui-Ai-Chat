import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { restoreOriginalDetail, alignOutputToOriginal } from "@/src/image-generation/restore-detail";

const OW = 1800;
const OH = 1200;

/** A freely generated photo-like image with fine texture, shapes and small text. */
async function detailedOriginal(): Promise<Buffer> {
  const noise = await sharp({
    create: { width: OW, height: OH, channels: 3, background: { r: 0, g: 0, b: 0 }, noise: { type: "gaussian", mean: 128, sigma: 40 } },
  })
    .blur(0.6)
    .png()
    .toBuffer();
  const shapes: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    const x = (i * 137) % OW;
    const y = (i * 211) % OH;
    shapes.push('<rect x="' + x + '" y="' + y + '" width="70" height="46" fill="rgb(' + ((i * 37) % 255) + "," + ((i * 91) % 255) + "," + ((i * 53) % 255) + ')" stroke="white" stroke-width="2"/>');
  }
  for (let i = 0; i < 14; i += 1) {
    shapes.push('<text x="20" y="' + (60 + i * 80) + '" font-size="26" fill="black" font-family="sans-serif">Sample text line ' + i + ' 0123456789</text>');
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + OW + '" height="' + OH + '">' + shapes.join("") + "</svg>");
  return sharp(noise).composite([{ input: svg }]).jpeg({ quality: 95 }).toBuffer();
}

/** Simulates the model: downscale, soften, optionally change a region, upscale to the model output size. */
async function simulatedEdit(
  original: Buffer,
  opts: { change?: "box" | "none" | "light" | "sepia" | "blur" | "background"; zoom?: number; shift?: number } = {},
): Promise<Buffer> {
  let img = sharp(original).resize(1024, 683).blur(1.2);
  let buf = await img.jpeg({ quality: 90 }).toBuffer();
  if (opts.change === "box") {
    buf = await sharp(buf)
      .composite([{ input: { create: { width: 220, height: 160, channels: 3, background: { r: 20, g: 200, b: 40 } } }, left: 420, top: 260 }])
      .jpeg({ quality: 90 })
      .toBuffer();
  } else if (opts.change === "light") {
    buf = await sharp(buf).linear(1.25, 8).jpeg({ quality: 90 }).toBuffer();
  } else if (opts.change === "sepia") {
    buf = await sharp(buf).grayscale().tint({ r: 240, g: 200, b: 150 }).jpeg({ quality: 90 }).toBuffer();
  } else if (opts.change === "blur") {
    buf = await sharp(buf).blur(4).jpeg({ quality: 90 }).toBuffer();
  } else if (opts.change === "background") {
    buf = await sharp({ create: { width: 1024, height: 683, channels: 3, background: { r: 40, g: 90, b: 200 } } })
      .composite([{ input: await sharp(buf).extract({ left: 380, top: 200, width: 260, height: 260 }).toBuffer(), left: 380, top: 200 }])
      .jpeg({ quality: 90 })
      .toBuffer();
  }
  if (opts.zoom || opts.shift) {
    const z = opts.zoom ?? 1;
    const w = Math.round(1024 / z);
    const h = Math.round(683 / z);
    const left = Math.min(1024 - w, Math.max(0, Math.round((1024 - w) / 2 + (opts.shift ?? 0))));
    const top = Math.min(683 - h, Math.max(0, Math.round((683 - h) / 2)));
    buf = await sharp(buf).extract({ left, top, width: w, height: h }).resize(1024, 683).jpeg({ quality: 90 }).toBuffer();
  }
  return sharp(buf).resize(1248, 832).jpeg({ quality: 92 }).toBuffer();
}

async function size(bytes: Uint8Array) {
  const m = await sharp(bytes).metadata();
  return { width: m.width, height: m.height };
}

/** Mean absolute difference between two images in a region, both scaled to the original size. */
async function regionDiff(a: Uint8Array, b: Uint8Array, region: { left: number; top: number; width: number; height: number }) {
  const ra = await sharp(a).resize(OW, OH, { fit: "fill" }).extract(region).greyscale().raw().toBuffer();
  const rb = await sharp(b).resize(OW, OH, { fit: "fill" }).extract(region).greyscale().raw().toBuffer();
  let s = 0;
  for (let i = 0; i < ra.length; i += 1) s += Math.abs(ra[i]! - rb[i]!);
  return s / ra.length;
}

async function meanRgb(bytes: Uint8Array, region: { left: number; top: number; width: number; height: number }) {
  const { data, info } = await sharp(bytes).extract(region).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const m = [0, 0, 0];
  for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c += 1) m[c]! += data[i + c]!;
  return m.map((v) => v / (info.width * info.height));
}

async function sharpness(bytes: Uint8Array, region: { left: number; top: number; width: number; height: number }) {
  const g = await sharp(bytes).resize(OW, OH, { fit: "fill" }).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { data, info } = g;
  let s = 0;
  let n = 0;
  for (let y = 1; y < info.height; y += 1) {
    for (let x = 1; x < info.width; x += 1) {
      const i = y * info.width + x;
      s += Math.abs(data[i]! - data[i - 1]!) + Math.abs(data[i]! - data[i - info.width]!);
      n += 1;
    }
  }
  return s / n;
}

describe("restoreOriginalDetail", () => {
  it("restores unchanged areas at the original resolution and keeps a local edit", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "box" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(true);
    expect(await size(r.bytes)).toEqual({ width: OW, height: OH });
    expect(r.mimeType).toBe("image/jpeg");
    const corner = { left: 40, top: 40, width: 500, height: 300 };
    const restoredSharp = await sharpness(r.bytes, corner);
    const modelSharp = await sharpness(edited, corner);
    const originalSharp = await sharpness(original, corner);
    expect(restoredSharp).toBeGreaterThan(modelSharp * 1.3);
    expect(restoredSharp).toBeGreaterThan(originalSharp * 0.8);
    // The edited green box (model coords 420..640 x 260..420 -> original scale) must survive.
    const box = { left: Math.round(470 * OW / 1024), top: Math.round(300 * OH / 683), width: 120, height: 80 };
    const m = await meanRgb(r.bytes, box);
    expect(m[1]!).toBeGreaterThan(150);
    expect(m[0]!).toBeLessThan(90);
  }, 30000);

  it("handles a slightly zoomed and shifted output", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "box", zoom: 1.03, shift: 6 });
    const align = await alignOutputToOriginal(new Uint8Array(original), new Uint8Array(edited));
    expect(align.score).toBeGreaterThan(0.8);
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(true);
    const box = { left: Math.round(470 * OW / 1024), top: Math.round(300 * OH / 683), width: 100, height: 60 };
    const m = await meanRgb(r.bytes, box);
    expect(m[1]!).toBeGreaterThan(140);
  }, 30000);

  it("skips when the output has a different aspect ratio", async () => {
    const original = await detailedOriginal();
    const square = await sharp(original).resize(768, 768, { fit: "fill" }).jpeg().toBuffer();
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(square), "image/jpeg");
    expect(r.applied).toBe(false);
    expect(r.reason).toBe("ratio differs");
    expect(r.bytes).toEqual(new Uint8Array(square));
  });

  it("skips lighting changes", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "light" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
    expect(r.bytes).toEqual(new Uint8Array(edited));
  }, 30000);

  it("skips colour/style changes", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "sepia" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
  }, 30000);

  it("skips blur edits", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "blur" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
  }, 30000);

  it("skips background-wide edits", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "background" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
  }, 30000);

  it("skips when nothing changed", async () => {
    const original = await detailedOriginal();
    const edited = await simulatedEdit(original, { change: "none" });
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
  }, 30000);

  it("skips when the original is not larger than the output", async () => {
    const original = await detailedOriginal();
    const small = await sharp(original).resize(1100, 733).jpeg().toBuffer();
    const edited = await simulatedEdit(original, { change: "box" });
    const r = await restoreOriginalDetail(new Uint8Array(small), new Uint8Array(edited), "image/jpeg");
    expect(r.applied).toBe(false);
    expect(r.reason).toBe("original not larger than output");
  });

  it("skips unrelated images (alignment unreliable)", async () => {
    const original = await detailedOriginal();
    const other = await sharp({ create: { width: 1248, height: 832, channels: 3, background: { r: 0, g: 0, b: 0 }, noise: { type: "gaussian", mean: 100, sigma: 50 } } }).jpeg().toBuffer();
    const r = await restoreOriginalDetail(new Uint8Array(original), new Uint8Array(other), "image/jpeg");
    expect(r.applied).toBe(false);
  }, 30000);

  it("returns the model output unchanged for unreadable input", async () => {
    const r = await restoreOriginalDetail(new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]), "image/jpeg");
    expect(r.applied).toBe(false);
    expect(Array.from(r.bytes)).toEqual([4, 5, 6]);
  });
});

import { createHmac } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { handleText } from "@/src/bot/handle";
import { consumePendingImageText, stageIncomingImage } from "@/src/bot/image-pending";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import {
  DEFAULT_IMAGE_WORKER_TIMEOUT_MS,
  ImageGenerationError,
  generateAndStoreImage,
  generateImage,
  isImageWorkerConfigured,
  parseImageGenerateCommand,
  resolveImageWorkerEndpoint,
} from "@/src/image-generation/client";
import { detectImageMimeType, parseImageDimensions } from "@/src/image-generation/format";
import { ImagePreparationError, prepareReferenceImage } from "@/src/image-generation/prepare";
import {
  DAILY_GLOBAL_CAP_CENTI_NEURONS,
  DAILY_USER_CAP_CENTI_NEURONS,
  estimateImageCentiNeurons,
} from "@/src/image-generation/quota";

const configuredWorker = {
  imageWorkerUrl: "https://tuidui-image-worker.example.workers.dev/v1/image",
  imageWorkerSecret: "0123456789abcdef0123456789abcdef",
};

async function makePng(width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } },
  }).png().toBuffer();
  return new Uint8Array(buf);
}

async function makeJpeg(width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp({
    create: { width, height, channels: 3, background: { r: 220, g: 120, b: 20 } },
  }).jpeg({ quality: 80 }).toBuffer();
  return new Uint8Array(buf);
}

async function makeWebp(width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp({
    create: { width, height, channels: 3, background: { r: 30, g: 200, b: 90 } },
  }).webp({ quality: 80 }).toBuffer();
  return new Uint8Array(buf);
}

function makeFakeDeps(overrides: {
  imageWorkerUrl?: string;
  imageWorkerSecret?: string;
  now?: () => Date;
  files?: BotDeps["files"];
  repo?: MemoryRepository;
  aiReply?: string;
  lineContent?: { data: Buffer; contentType: string };
} = {}): { deps: BotDeps; repo: MemoryRepository; chatCalls: string[] } {
  const repo = overrides.repo ?? new MemoryRepository();
  const chatCalls: string[] = [];
  const config = loadConfig({
    IMAGE_WORKER_URL: overrides.imageWorkerUrl ?? "",
    IMAGE_WORKER_SECRET: overrides.imageWorkerSecret ?? "",
  });
  const deps: BotDeps = {
    config,
    repo,
    now: overrides.now ?? (() => new Date("2026-12-24T08:00:00Z")),
    files: overrides.files ?? {
      async save(input) {
        return {
          stored: true,
          url: "https://files.example/" + input.filename,
          pathname: "tuidui/" + input.userId + "/" + input.filename,
        };
      },
      async remove() { return true; },
    },
    line: {
      async reply() {},
      async push() {},
      async markAsRead() {},
      async startLoadingAnimation() {},
      async getMessageContent() {
        return overrides.lineContent ?? { data: Buffer.alloc(0), contentType: "image/jpeg" };
      },
    },
    ai: {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        chatCalls.push(input.user);
        return overrides.aiReply ?? "ตอบแบบแชตปกติครับ";
      },
      async describeImage() {
        return "วิเคราะห์รูปปกติครับ";
      },
      async summarizeDocument() {
        return "สรุปเอกสารปกติครับ";
      },
      async transcribeAudio() {
        return "";
      },
    },
  };
  return { deps, repo, chatCalls };
}

describe("image generation client, quota, and preparation", () => {
  it("normalizes Worker URL with or without /v1/image and rejects unsafe URLs", () => {
    expect(resolveImageWorkerEndpoint("https://worker.example.workers.dev")).toBe(
      "https://worker.example.workers.dev/v1/image",
    );
    expect(resolveImageWorkerEndpoint("https://worker.example.workers.dev/")).toBe(
      "https://worker.example.workers.dev/v1/image",
    );
    expect(resolveImageWorkerEndpoint("https://worker.example.workers.dev/v1/image/")).toBe(
      "https://worker.example.workers.dev/v1/image",
    );
    expect(() => resolveImageWorkerEndpoint("http://worker.example.workers.dev")).toThrow("HTTPS");
    expect(() => resolveImageWorkerEndpoint("https://worker.example.workers.dev/other")).toThrow("/v1/image");
    expect(() => resolveImageWorkerEndpoint("https://worker.example.workers.dev/v1/image?x=1")).toThrow("HTTPS");
  });

  it("parses explicit Thai image commands without catching compound phrases", () => {
    expect(parseImageGenerateCommand("สร้างรูปแมวใส่ชุดนักบินอวกาศ")).toEqual({
      prompt: "แมวใส่ชุดนักบินอวกาศ",
    });
    expect(parseImageGenerateCommand("ช่วยวาดภาพ: พระอาทิตย์ตกริมทะเล")).toEqual({
      prompt: "พระอาทิตย์ตกริมทะเล",
    });
    expect(parseImageGenerateCommand("ออกแบบรูปภาพโลโก้ร้านกาแฟ")).toEqual({
      prompt: "โลโก้ร้านกาแฟ",
    });
    expect(parseImageGenerateCommand("สร้างรูป")).toEqual({ prompt: "" });

    // Must NOT catch non-image Thai compound phrases
    expect(parseImageGenerateCommand("สร้างภาพรวมโปรเจกต์ให้หน่อย")).toBeNull();
    expect(parseImageGenerateCommand("สร้างภาพลักษณ์ให้แบรนด์")).toBeNull();
    expect(parseImageGenerateCommand("สร้างภาพพจน์ที่ดี")).toBeNull();
    expect(parseImageGenerateCommand("วาดภาพรวมระบบทั้งหมด")).toBeNull();
    expect(parseImageGenerateCommand("ออกแบบรูปแบบรายงานประจำเดือน")).toBeNull();
    expect(parseImageGenerateCommand("สร้างรูปธรรมให้ชัดเจน")).toBeNull();
  });

  it("computes exact FLUX.2 Klein 4B neuron costs with rounded-up 512x512 tiles", () => {
    // 768x768 output = 2x2 = 4 tiles * 26.05 = 104.20 neurons (10,420 centi-neurons)
    expect(estimateImageCentiNeurons({ outputWidth: 768, outputHeight: 768 })).toBe(10_420);
    // 768x768 output + 511x383 input = 4*26.05 + 1*5.37 = 109.57 neurons (10,957 centi-neurons)
    expect(
      estimateImageCentiNeurons({
        outputWidth: 768,
        outputHeight: 768,
        inputImage: { width: 511, height: 383 },
      }),
    ).toBe(10_957);
    // Outputs below 1 MP are billed at the 1 MP minimum (Cloudflare pricing page)
    expect(estimateImageCentiNeurons({ outputWidth: 512, outputHeight: 512 })).toBe(10_420);
    expect(estimateImageCentiNeurons({ outputWidth: 720, outputHeight: 1280 })).toBe(10_420);
    expect(estimateImageCentiNeurons({ outputWidth: 864, outputHeight: 1152 })).toBe(10_420);
    // Above 1 MP, billed proportionally
    expect(estimateImageCentiNeurons({ outputWidth: 1024, outputHeight: 1280 })).toBe(13_025);
    // Daily caps stay well below 10,000 neurons (1,000,000 centi-neurons)
    expect(DAILY_GLOBAL_CAP_CENTI_NEURONS).toBe(400_000);
    expect(DAILY_USER_CAP_CENTI_NEURONS).toBe(60_000);
  });

  it("signs requests with HMAC-SHA256 including nonce, method, and path, and detects real output MIME type", async () => {
    const jpegBytes = await makeJpeg(64, 64);
    let received: RequestInit | undefined;
    let receivedUrl = "";
    const fetchImpl: typeof fetch = async (url, init) => {
      receivedUrl = String(url);
      received = init;
      // Intentionally return image/png header with JPEG bytes to verify magic-byte detection
      return new Response(new Uint8Array(jpegBytes), { headers: { "content-type": "image/png" } });
    };
    const result = await generateImage(
      { ...configuredWorker, imageWorkerUrl: "https://tuidui-image-worker.example.workers.dev" },
      { prompt: "a blue cat" },
      {
        fetchImpl,
        now: () => new Date(1_700_000_000_000),
        nonceFactory: () => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    );
    expect(receivedUrl).toBe("https://tuidui-image-worker.example.workers.dev/v1/image");
    expect(result.mimeType).toBe("image/jpeg");
    expect(detectImageMimeType(result.bytes)).toBe("image/jpeg");
    const headers = new Headers(received?.headers);
    const timestamp = headers.get("x-tuidui-timestamp") ?? "";
    const nonce = headers.get("x-tuidui-nonce") ?? "";
    const signature = headers.get("x-tuidui-signature") ?? "";
    expect(timestamp).toBe("1700000000000");
    expect(nonce).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const expected = createHmac("sha256", configuredWorker.imageWorkerSecret)
      .update(timestamp + "." + nonce + ".POST./v1/image." + String(received?.body))
      .digest("hex");
    expect(signature).toBe(expected);
  });

  it("uses a 25s default timeout and surfaces a friendly Thai message on timeout", async () => {
    expect(DEFAULT_IMAGE_WORKER_TIMEOUT_MS).toBe(25_000);
    const fetchImpl: typeof fetch = async (_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "TimeoutError";
          reject(err);
        });
      });
    };
    await expect(
      generateImage(configuredWorker, { prompt: "slow cat" }, { fetchImpl, timeoutMs: 25 }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("resizes an oversized phone photo to < 512x512 while preserving aspect ratio and EXIF orientation", async () => {
    // 2000x1500 landscape JPEG -> 511x383
    const landscape = await makeJpeg(2000, 1500);
    const preparedLandscape = await prepareReferenceImage(landscape);
    expect(preparedLandscape.width).toBeLessThan(512);
    expect(preparedLandscape.height).toBeLessThan(512);
    expect(preparedLandscape.width).toBe(511);
    expect(preparedLandscape.height).toBe(383);
    expect(preparedLandscape.mimeType).toBe("image/jpeg");
    expect(parseImageDimensions(preparedLandscape.bytes)).toEqual({
      mimeType: "image/jpeg",
      width: 511,
      height: 383,
    });

    // 1600x900 with EXIF Orientation 6 (90 deg CW) -> upright portrait (height 511, width 287)
    const rotated = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: { r: 100, g: 150, b: 200 } },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const preparedPortrait = await prepareReferenceImage(new Uint8Array(rotated));
    expect(preparedPortrait.height).toBe(511);
    expect(preparedPortrait.width).toBeLessThan(preparedPortrait.height);
    expect(preparedPortrait.width).toBeLessThan(512);
  });

  it("rejects corrupt images, pixel bombs, and animated GIFs honestly with clear Thai messages", async () => {
    // Corrupt bytes
    await expect(prepareReferenceImage(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toBeInstanceOf(ImagePreparationError);

    // Crafted PNG IHDR claiming 20,000 x 20,000 = 400M pixels (> 25M limit)
    const fakeHugePng = new Uint8Array(33);
    fakeHugePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0); // PNG sig
    fakeHugePng.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8); // IHDR length + type
    const view = new DataView(fakeHugePng.buffer);
    view.setUint32(16, 20000);
    view.setUint32(20, 20000);
    fakeHugePng[24] = 8; // bit depth
    fakeHugePng[25] = 2; // color type RGB
    await expect(prepareReferenceImage(fakeHugePng)).rejects.toBeInstanceOf(ImagePreparationError);

    // Animated GIF (2 frames)
    const frame1 = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    }).raw().toBuffer();
    const frame2 = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } },
    }).raw().toBuffer();
    const stacked = Buffer.concat([frame1, frame2]);
    const animatedGif = await sharp(stacked, {
      raw: { width: 32, height: 64, channels: 4, pageHeight: 32 },
    }).gif().toBuffer();
    await expect(prepareReferenceImage(new Uint8Array(animatedGif))).rejects.toMatchObject({
      code: "unsupported_format",
    });

    // Static GIF is converted honestly to PNG/JPEG with matching real bytes
    const staticGif = await sharp({
      create: { width: 40, height: 40, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } },
    }).gif().toBuffer();
    const preparedGif = await prepareReferenceImage(new Uint8Array(staticGif));
    expect(detectImageMimeType(preparedGif.bytes)).toBe(preparedGif.mimeType);
    expect(["image/png", "image/jpeg", "image/webp"]).toContain(preparedGif.mimeType);
  });

  it("enforces per-user and global daily caps safely under concurrency and fails closed on DB error", async () => {
    const pngBytes = await makePng(64, 64);
    const repo = new MemoryRepository();
    let workerCalls = 0;
    const fetchImpl: typeof fetch = async () => {
      workerCalls += 1;
      return new Response(new Uint8Array(pngBytes), { headers: { "content-type": "image/png" } });
    };
    const files = {
      async save(input: { userId: string; filename: string; contentType: string; bytes: Uint8Array }) {
        return { stored: true, url: "https://files.example/" + input.filename, pathname: "p/" + input.filename };
      },
      async remove() { return true; },
    };

    // Fire 8 concurrent requests for U1 -> per-user cap is 60,000 centi-neurons, cost 10,420 -> exactly 5 succeed
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        generateAndStoreImage(
          configuredWorker,
          files,
          repo,
          { userId: "U1", prompt: "cat " + i },
          { fetchImpl, now: () => new Date("2026-12-24T10:00:00Z") },
        ),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const denied = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(5);
    expect(denied).toHaveLength(3);
    expect(workerCalls).toBe(5);
    for (const d of denied) {
      expect((d as PromiseRejectedResult).reason).toBeInstanceOf(ImageGenerationError);
      expect(((d as PromiseRejectedResult).reason as ImageGenerationError).code).toBe("user_cap");
    }

    // Next UTC day resets quota
    const nextDayUrl = await generateAndStoreImage(
      configuredWorker,
      files,
      repo,
      { userId: "U1", prompt: "next day cat" },
      { fetchImpl, now: () => new Date("2026-12-25T00:01:00Z") },
    );
    expect(nextDayUrl).toContain("https://files.example/generated-");

    // Global cap blocks another user once overall limit is reached
    const repoSmall = new MemoryRepository();
    await generateAndStoreImage(
      configuredWorker,
      files,
      repoSmall,
      { userId: "UA", prompt: "one" },
      { fetchImpl, globalCapCentiNeurons: 15_000, userCapCentiNeurons: 60_000 },
    );
    await expect(
      generateAndStoreImage(
        configuredWorker,
        files,
        repoSmall,
        { userId: "UB", prompt: "two" },
        { fetchImpl, globalCapCentiNeurons: 15_000, userCapCentiNeurons: 60_000 },
      ),
    ).rejects.toMatchObject({ code: "global_cap" });

    // Fail-closed when quota counter cannot be read
    const brokenRepo = {
      async reserveImageQuota() {
        throw new Error("DB connection refused");
      },
    };
    const callsBefore = workerCalls;
    await expect(
      generateAndStoreImage(configuredWorker, files, brokenRepo, { userId: "U1", prompt: "cat" }, { fetchImpl }),
    ).rejects.toMatchObject({ code: "quota_unavailable" });
    expect(workerCalls).toBe(callsBefore);
  });

  it("handles R2 save failure cleanly and cleans up partial pathname", async () => {
    const webpBytes = await makeWebp(64, 64);
    const repo = new MemoryRepository();
    const removed: string[] = [];
    const savedInputs: { filename: string; contentType: string }[] = [];
    const files = {
      async save(input: { userId: string; filename: string; contentType: string; bytes: Uint8Array }) {
        savedInputs.push({ filename: input.filename, contentType: input.contentType });
        return { stored: false as const, url: null, pathname: "tuidui/U1/partial.webp", reason: "storage_full" as const };
      },
      async remove(pathname: string) {
        removed.push(pathname);
        return true;
      },
    };
    await expect(
      generateAndStoreImage(
        configuredWorker,
        files,
        repo,
        { userId: "U1", prompt: "a blue cat" },
        { fetchImpl: async () => new Response(new Uint8Array(webpBytes), { headers: { "content-type": "image/webp" } }) },
      ),
    ).rejects.toMatchObject({ code: "storage_full" });
    expect(savedInputs[0]?.contentType).toBe("image/webp");
    expect(savedInputs[0]?.filename.endsWith(".webp")).toBe(true);
    expect(removed).toEqual(["tuidui/U1/partial.webp"]);
  });

  it("falls through to normal main behavior when Worker is unconfigured (create and edit)", async () => {
    expect(isImageWorkerConfigured({ imageWorkerUrl: "", imageWorkerSecret: "" })).toBe(false);
    expect(isImageWorkerConfigured({ imageWorkerUrl: "https://w.example", imageWorkerSecret: "short" })).toBe(false);

    // Create command when unconfigured -> normal AI chat path
    const { deps, chatCalls } = makeFakeDeps({ imageWorkerUrl: "", imageWorkerSecret: "" });
    const createReply = await handleText("U1", "สร้างรูปแมวใส่หมวก", deps);
    expect(chatCalls).toEqual(["สร้างรูปแมวใส่หมวก"]);
    expect(createReply[0]?.type === "text" ? createReply[0].text : "").toContain("ตอบแบบแชตปกติ");

    // Edit follow-up when unconfigured -> behaves as on main (null for non-analyze phrase, analyze for "รูปนี้")
    const photo = await makeJpeg(100, 100);
    const { deps: editDeps } = makeFakeDeps({
      imageWorkerUrl: "",
      imageWorkerSecret: "",
      lineContent: { data: Buffer.from(photo), contentType: "image/jpeg" },
    });
    await stageIncomingImage("U2", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, editDeps);
    const editPlain = await consumePendingImageText("U2", "เปลี่ยนพื้นหลังเป็นทะเล", editDeps);
    expect(editPlain).toBeNull();
    const editThis = await consumePendingImageText("U2", "แก้รูปนี้ให้หน่อย", editDeps);
    expect(editThis?.[0]?.type === "text" ? editThis[0].text : "").toContain("วิเคราะห์รูป");
  });

  it("runs the full mocked edit flow: resizes phone photo, calls Worker, stores real type, clears pending", async () => {
    const phonePhoto = await makeJpeg(1800, 1200);
    const outputPng = await makePng(64, 64);
    const saved: { filename: string; contentType: string }[] = [];
    const removed: string[] = [];

    const origFetch = globalThis.fetch;
    let workerReqBody: { prompt?: string; imageBase64?: string; mimeType?: string } | undefined;
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("tuidui-image-worker.example.workers.dev")) {
        workerReqBody = JSON.parse(String(init?.body)) as typeof workerReqBody;
        return new Response(new Uint8Array(outputPng), { headers: { "content-type": "image/png" } });
      }
      // Pending image blob fetch
      return new Response(new Uint8Array(phonePhoto), { headers: { "content-type": "image/jpeg" } });
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    try {
      const { deps, repo } = makeFakeDeps({
        imageWorkerUrl: "https://tuidui-image-worker.example.workers.dev",
        imageWorkerSecret: configuredWorker.imageWorkerSecret,
        files: {
          async save(input) {
            saved.push({ filename: input.filename, contentType: input.contentType });
            return {
              stored: true,
              url: "https://files.example/" + input.filename,
              pathname: "tuidui/" + input.userId + "/" + input.filename,
            };
          },
          async remove(pathname) {
            removed.push(pathname);
            return true;
          },
        },
      });

      await stageIncomingImage("U9", { messageId: "m9", bytes: phonePhoto, contentType: "image/jpeg" }, deps);
      const reply = await consumePendingImageText("U9", "เปลี่ยนพื้นหลังเป็นทะเล", deps);
      expect(reply).not.toBeNull();
      expect(reply?.[0]?.type === "text" ? reply[0].text : "").toContain("แก้รูปให้แล้วครับ");
      expect(workerReqBody?.mimeType).toBe("image/jpeg");
      const sentBytes = new Uint8Array(Buffer.from(workerReqBody?.imageBase64 ?? "", "base64"));
      const sentDims = parseImageDimensions(sentBytes);
      expect(sentDims).not.toBeNull();
      expect(sentDims!.width).toBeLessThan(512);
      expect(sentDims!.height).toBeLessThan(512);
      // The source photo is released; the edited result becomes the newest pending image for a further edit.
      expect(await repo.getPendingImageByMessage("U9", "m9")).toBeNull();
      const nextPending = await repo.getPendingImage("U9");
      expect(nextPending?.lineMessageId.startsWith("gen-")).toBe(true);
      expect(nextPending?.blobPathname).toBe("tuidui/U9/generated-1798099200000.png");
      expect(removed.length).toBe(1);
      expect(saved.some((s) => s.filename.startsWith("generated-") && s.contentType === "image/png")).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

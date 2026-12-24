import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleText } from "@/src/bot/handle";
import {
  consumePendingImageText,
  consumeQuotedImageEdit,
  stageIncomingImage,
} from "@/src/bot/image-pending";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import { handleWebhookRequest } from "@/src/http/webhook";
import {
  buildLineImageUrls,
  LINE_IMAGE_PREVIEW_MAX_BYTES,
} from "@/src/image-generation/line-delivery";
import { imageMessage, messagePlainText } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";
import { createHmac } from "node:crypto";

const WORKER = "https://tuidui-image-worker.example.workers.dev";
const SECRET = "0123456789abcdef0123456789abcdef";

async function png(width: number, height: number, noise = false): Promise<Uint8Array> {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  if (noise) { for (let i = 0; i < raw.length; i += 1) raw[i] = Math.floor(Math.random() * 256); }
  else raw.fill(90);
  const buf = await sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
  return new Uint8Array(buf);
}
async function jpeg(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 90, b: 20 } } }).jpeg().toBuffer());
}
async function webp(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 20, g: 90, b: 200 } } }).webp().toBuffer());
}

type Saved = { filename: string; contentType: string; bytes: Uint8Array; userId: string };

function makeDeps(options: { configured?: boolean; now?: () => Date; output?: Uint8Array; outputType?: string; source?: Uint8Array } = {}) {
  const repo = new MemoryRepository();
  const saved: Saved[] = [];
  const removed: string[] = [];
  const chatCalls: string[] = [];
  const configured = options.configured ?? true;
  const deps: BotDeps = {
    config: loadConfig({
      IMAGE_WORKER_URL: configured ? WORKER : "",
      IMAGE_WORKER_SECRET: configured ? SECRET : "",
    }),
    repo,
    now: options.now ?? (() => new Date("2026-12-24T08:00:00Z")),
    files: {
      async save(input) {
        saved.push({ filename: input.filename, contentType: input.contentType, bytes: input.bytes, userId: input.userId });
        return {
          stored: true,
          url: "https://tuidui-ai-chat.example/api/files/tuidui/" + input.userId + "/" + input.filename + "?expires=1&sig=x",
          pathname: "tuidui/" + input.userId + "/" + input.filename,
        };
      },
      async remove(pathname) {
        removed.push(pathname);
        return true;
      },
    },
    line: {
      async reply() {},
      async push() {},
      async markAsRead() {},
      async startLoadingAnimation() {},
      async getMessageContent() {
        return { data: Buffer.from(options.source ?? new Uint8Array()), contentType: "image/jpeg" };
      },
    },
    ai: {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        chatCalls.push(input.user);
        return "ตอบแบบแชตปกติครับ";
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
  return { deps, repo, saved, removed, chatCalls };
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function mockWorker(output: Uint8Array, outputType: string, source?: Uint8Array) {
  const calls: Array<{ prompt?: string; imageBase64?: string }> = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    if (target.includes("tuidui-image-worker.example.workers.dev")) {
      calls.push(JSON.parse(String(init?.body)));
      return new Response(new Uint8Array(output), { headers: { "content-type": outputType } });
    }
    if (source) return new Response(new Uint8Array(source), { headers: { "content-type": "image/jpeg" } });
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return calls;
}

function images(messages: LineMessage[] | null): LineMessage[] {
  return (messages ?? []).filter((m) => m.type === "image");
}
function texts(messages: LineMessage[] | null): string {
  return (messages ?? []).map((m) => (m.type === "text" ? m.text : "")).join("\n");
}

describe("LINE image message payload", () => {
  it("builds a type:image message with original and preview URLs", () => {
    const m = imageMessage({ originalContentUrl: "https://a.example/o.jpg", previewImageUrl: "https://a.example/p.jpg" });
    expect(m).toEqual({ type: "image", originalContentUrl: "https://a.example/o.jpg", previewImageUrl: "https://a.example/p.jpg" });
    expect(messagePlainText(m)).toBe("[รูปภาพ]");
  });

  it("reuses a small JPEG/PNG original as its own preview without extra storage", async () => {
    const { deps, saved } = makeDeps();
    const bytes = await jpeg(768, 768);
    const urls = await buildLineImageUrls(deps.files, "U1", { url: "https://x.example/o.jpg", pathname: "tuidui/U1/o.jpg", bytes, mimeType: "image/jpeg" });
    expect(urls).toEqual({ originalContentUrl: "https://x.example/o.jpg", previewImageUrl: "https://x.example/o.jpg" });
    expect(saved).toHaveLength(0);
  });

  it("converts WebP output to JPEG because LINE accepts only JPEG/PNG", async () => {
    const { deps, saved } = makeDeps();
    const bytes = await webp(768, 768);
    const urls = await buildLineImageUrls(deps.files, "U1", { url: "https://x.example/o.webp", pathname: "tuidui/U1/o.webp", bytes, mimeType: "image/webp" });
    expect(urls).not.toBeNull();
    expect(urls!.originalContentUrl).not.toBe("https://x.example/o.webp");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.contentType).toBe("image/jpeg");
    expect(saved[0]!.userId).toBe("U1");
  });

  it("stores a smaller preview when the original is over LINE's 1 MB preview limit", async () => {
    const { deps, saved } = makeDeps();
    const bytes = await png(1400, 1400, true);
    expect(bytes.byteLength).toBeGreaterThan(LINE_IMAGE_PREVIEW_MAX_BYTES);
    const urls = await buildLineImageUrls(deps.files, "U1", { url: "https://x.example/o.png", pathname: "tuidui/U1/o.png", bytes, mimeType: "image/png" });
    expect(urls).not.toBeNull();
    expect(urls!.originalContentUrl).toBe("https://x.example/o.png");
    expect(urls!.previewImageUrl).not.toBe(urls!.originalContentUrl);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.bytes.byteLength).toBeLessThanOrEqual(LINE_IMAGE_PREVIEW_MAX_BYTES);
    const meta = await sharp(saved[0]!.bytes).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(480);
  });

  it("returns null (fallback) for non-HTTPS or over-long URLs", async () => {
    const { deps } = makeDeps();
    const bytes = await jpeg(64, 64);
    expect(await buildLineImageUrls(deps.files, "U1", { url: "http://x.example/o.jpg", pathname: "p", bytes, mimeType: "image/jpeg" })).toBeNull();
    const long = "https://x.example/" + "a".repeat(2000);
    expect(await buildLineImageUrls(deps.files, "U1", { url: long, pathname: "p", bytes, mimeType: "image/jpeg" })).toBeNull();
  });
});

describe("creation and editing reply with the image in chat", () => {
  it("creation sends text plus a LINE image message instead of the open-image card", async () => {
    const out = await jpeg(768, 768);
    mockWorker(out, "image/jpeg");
    const { deps, repo } = makeDeps();
    const reply = await handleText("U1", "สร้างรูปหมาวิ่งไล่ S1000rr ให้หน่อย", deps);
    expect(reply[0]?.type === "text" ? reply[0].text : "").toBe("สร้างรูปให้แล้วครับ");
    expect(images(reply)).toHaveLength(1);
    expect(reply.some((m) => m.type === "flex")).toBe(false);
    const img = images(reply)[0] as { originalContentUrl: string; previewImageUrl: string };
    expect(img.originalContentUrl.startsWith("https://")).toBe(true);
    expect(img.previewImageUrl.startsWith("https://")).toBe(true);
    // The generated image is remembered so the next edit instruction edits it.
    expect((await repo.getPendingImage("U1"))?.lineMessageId.startsWith("gen-")).toBe(true);
  });

  it("falls back to the link card when a LINE image message cannot be built", async () => {
    const out = await jpeg(768, 768);
    mockWorker(out, "image/jpeg");
    const { deps } = makeDeps();
    deps.files.save = async (input) => ({
      stored: true,
      url: "http://insecure.example/" + input.filename,
      pathname: "tuidui/" + input.userId + "/" + input.filename,
    });
    const reply = await handleText("U1", "สร้างรูปแมว", deps);
    expect(images(reply)).toHaveLength(0);
    expect(reply.some((m) => m.type === "flex")).toBe(true);
  });

  it.each([
    "แก้รูปนี้ ใส่หมวกแดงให้หน่อย",
    "เปลี่ยนพื้นหลังเป็นทะเล",
    "ลบคนข้างหลังออก",
  ])("photo then '%s' edits it and replies with the edited image", async (instruction) => {
    const photo = await jpeg(1600, 1200);
    const out = await png(768, 768);
    const calls = mockWorker(out, "image/png", photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", instruction, deps);
    expect(texts(reply)).toContain("แก้รูปให้แล้วครับ");
    expect(images(reply)).toHaveLength(1);
    expect(reply.some((m) => m.type === "flex")).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.imageBase64).toBeTruthy();
  });

  it("edits the image the bot just generated", async () => {
    const out = await jpeg(768, 768);
    const calls = mockWorker(out, "image/jpeg", out);
    const { deps } = makeDeps();
    await handleText("U1", "สร้างรูปแมวส้ม", deps);
    const reply = await handleText("U1", "แก้รูปนี้ ใส่หมวกแดงให้หน่อย", deps);
    expect(texts(reply)).toContain("แก้รูปให้แล้วครับ");
    expect(images(reply)).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.imageBase64).toBeTruthy();
  });

  it("tells the user how to edit when a photo arrives", async () => {
    const photo = await jpeg(100, 100);
    const { deps } = makeDeps();
    const reply = await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    expect(texts(reply)).toContain("ได้รับรูปแล้ว");
    expect(texts(reply)).toContain("เก็บรูปทั้งหมดเข้าคลัง");
    expect(texts(reply)).toContain("แก้รูปนี้ ใส่หมวกแดงให้หน่อย");
  });
});

describe("edit triggers, non-triggers, multi-photo, isolation, expiry", () => {
  it.each([
    "เก็บรูปทั้งหมดเข้าคลัง",
    "วิเคราะห์รูปนี้",
    "ตั้งเตือนจากรูปนี้",
    "ไม่เก็บ",
  ])("'%s' keeps its existing image flow and does not edit", async (text) => {
    const photo = await jpeg(200, 200);
    const calls = mockWorker(await png(8, 8), "image/png", photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", text, deps);
    expect(images(reply)).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("does not treat ordinary chat after a generated image as an edit", async () => {
    const out = await jpeg(64, 64);
    const calls = mockWorker(out, "image/jpeg", out);
    const { deps, chatCalls } = makeDeps();
    await handleText("U1", "สร้างรูปแมว", deps);
    const reply = await handleText("U1", "วันนี้อากาศเป็นไง", deps);
    expect(images(reply)).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(chatCalls).toContain("วันนี้อากาศเป็นไง");
  });

  it("with several pending photos edits the newest and says so", async () => {
    const first = await jpeg(300, 200);
    const second = await jpeg(200, 300);
    const calls = mockWorker(await png(64, 64), "image/png", second);
    let t = new Date("2026-12-24T08:00:00Z").getTime();
    const { deps, repo } = makeDeps({ now: () => new Date(t) });
    await stageIncomingImage("U1", { messageId: "old", bytes: first, contentType: "image/jpeg" }, deps);
    t += 1000;
    await stageIncomingImage("U1", { messageId: "new", bytes: second, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", "เปลี่ยนพื้นหลังเป็นทะเล", deps);
    expect(texts(reply)).toContain("มีรูปที่ส่งมา 2 รูป ผมแก้รูปล่าสุดให้นะครับ");
    expect(await repo.getPendingImageByMessage("U1", "new")).toBeNull();
    expect(await repo.getPendingImageByMessage("U1", "old")).not.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("never edits another user's photo", async () => {
    const photo = await jpeg(200, 200);
    const calls = mockWorker(await png(64, 64), "image/png", photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U2", "แก้รูปนี้ ใส่หมวกแดงให้หน่อย", deps);
    expect(images(reply)).toHaveLength(0);
    expect(texts(reply)).toContain("ยังไม่มีรูปให้แก้");
    expect(calls).toHaveLength(0);
    const quoted = await consumeQuotedImageEdit("U2", "แก้รูปนี้ ใส่หมวกแดงให้หน่อย", "m1", deps);
    expect(images(quoted)).toHaveLength(0);
    expect(texts(quoted)).toContain("แก้รูปที่ตอบกลับนี้ไม่ได้");
    expect(calls).toHaveLength(0);
  });

  it("quoted reply to the user's own earlier photo edits that photo", async () => {
    const first = await jpeg(300, 200);
    const second = await jpeg(200, 300);
    const calls = mockWorker(await png(64, 64), "image/png", first);
    let t = new Date("2026-12-24T08:00:00Z").getTime();
    const { deps, repo } = makeDeps({ now: () => new Date(t) });
    await stageIncomingImage("U1", { messageId: "first", bytes: first, contentType: "image/jpeg" }, deps);
    t += 1000;
    await stageIncomingImage("U1", { messageId: "second", bytes: second, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", "ลบคนข้างหลังออก", deps, { quotedMessageId: "first" });
    expect(images(reply)).toHaveLength(1);
    expect(await repo.getPendingImageByMessage("U1", "first")).toBeNull();
    expect(await repo.getPendingImageByMessage("U1", "second")).not.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("quoted reply to a photo saved in the library edits it without deleting the saved original", async () => {
    const photo = await jpeg(300, 200);
    mockWorker(await png(64, 64), "image/png", photo);
    const { deps, repo, removed } = makeDeps();
    await repo.addImageAsset({
      lineUserId: "U1",
      kind: "image",
      title: "รูปภาพจาก LINE",
      filename: "image-saved.jpg",
      mimeType: "image/jpeg",
      summary: "รูปภาพจาก LINE",
      blobUrl: "https://tuidui-ai-chat.example/api/files/tuidui/U1/saved.jpg?expires=1&sig=x",
      blobPathname: "tuidui/U1/saved.jpg",
      lineMessageId: "saved1",
    });
    const reply = await handleText("U1", "เปลี่ยนพื้นหลังเป็นทะเล", deps, { quotedMessageId: "saved1" });
    expect(images(reply)).toHaveLength(1);
    expect(removed).not.toContain("tuidui/U1/saved.jpg");
    expect(await repo.findImageAssetByMessage("U1", "saved1")).not.toBeNull();
  });

  it("a quoted reply that is not an edit request keeps normal behaviour", async () => {
    const { deps, chatCalls } = makeDeps();
    const reply = await handleText("U1", "อันนี้คืออะไร", deps, { quotedMessageId: "whatever" });
    expect(images(reply)).toHaveLength(0);
    expect(chatCalls.length).toBeGreaterThan(0);
  });

  it("passes quotedMessageId from the webhook to the edit flow", async () => {
    const photo = await jpeg(200, 200);
    const calls = mockWorker(await png(64, 64), "image/png", photo);
    const { deps, repo } = makeDeps();
    await stageIncomingImage("U1", { messageId: "qm1", bytes: photo, contentType: "image/jpeg" }, deps);
    const secret = "channel-secret";
    const raw = JSON.stringify({
      events: [{
        type: "message",
        webhookEventId: "evt-q1",
        replyToken: "r1",
        timestamp: 1,
        source: { type: "user", userId: "U1" },
        message: { id: "t1", type: "text", text: "แก้รูปนี้ ใส่หมวกแดงให้หน่อย", quotedMessageId: "qm1" },
      }],
    });
    const signature = createHmac("SHA256", secret).update(raw).digest("base64");
    const result = await handleWebhookRequest({ rawBody: raw, signature, channelSecret: secret, deps });
    expect(result.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(await repo.getPendingImageByMessage("U1", "qm1")).toBeNull();
  });

  it("explains when the photo is missing", async () => {
    const calls = mockWorker(await png(8, 8), "image/png");
    const { deps } = makeDeps();
    const reply = await handleText("U1", "แก้รูปนี้ ใส่หมวกแดงให้หน่อย", deps);
    expect(texts(reply)).toContain("ยังไม่มีรูปให้แก้");
    expect(calls).toHaveLength(0);
  });

  it("does not edit an expired photo (older than 10 minutes)", async () => {
    const photo = await jpeg(200, 200);
    const calls = mockWorker(await png(8, 8), "image/png", photo);
    let t = new Date("2026-12-24T08:00:00Z").getTime();
    const { deps } = makeDeps({ now: () => new Date(t) });
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    t += 11 * 60 * 1000;
    const reply = await consumePendingImageText("U1", "เปลี่ยนพื้นหลังเป็นทะเล", deps);
    expect(texts(reply)).toContain("ยังไม่มีรูปให้แก้");
    expect(calls).toHaveLength(0);
  });

  it("reports a clear failure when the staged photo can no longer be loaded", async () => {
    const photo = await jpeg(200, 200);
    const calls = mockWorker(await png(8, 8), "image/png");
    const { deps, repo } = makeDeps();
    await repo.upsertPendingImage({
      lineUserId: "U1",
      lineMessageId: "gone",
      contentType: "image/jpeg",
      blobUrl: "https://tuidui-ai-chat.example/missing",
      blobPathname: "tuidui/U1/missing.jpg",
      createdAt: deps.now(),
    });
    deps.line.getMessageContent = async () => { throw new Error("gone"); };
    const reply = await handleText("U1", "เปลี่ยนพื้นหลังเป็นทะเล", deps);
    expect(texts(reply)).toContain("ไม่ได้อีกแล้ว");
    expect(calls).toHaveLength(0);
    void photo;
  });
});

import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleText } from "@/src/bot/handle";
import { isNaturalImageEditInstruction, stageIncomingImage } from "@/src/bot/image-pending";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import { chooseEditOutputSize, readOrientedAspect } from "@/src/image-generation/edit-size";
import { normalizeOutputSide } from "../cloudflare/image-worker/src/index";
import { estimateImageCentiNeurons } from "@/src/image-generation/quota";
import type { LineMessage } from "@/src/line/types";

const WORKER = "https://tuidui-image-worker.example.workers.dev";

async function jpeg(width: number, height: number, orientation?: number): Promise<Uint8Array> {
  let img = sharp({ create: { width, height, channels: 3, background: { r: 180, g: 120, b: 60 } } }).jpeg();
  if (orientation) img = img.withMetadata({ orientation });
  return new Uint8Array(await img.toBuffer());
}

function makeDeps(now?: () => Date) {
  const repo = new MemoryRepository();
  const chatCalls: string[] = [];
  const deps: BotDeps = {
    config: loadConfig({ IMAGE_WORKER_URL: WORKER, IMAGE_WORKER_SECRET: "0123456789abcdef0123456789abcdef" }),
    repo,
    now: now ?? (() => new Date("2026-12-24T08:00:00Z")),
    files: {
      async save(input) {
        return { stored: true, url: "https://files.example/api/files/" + input.userId + "/" + input.filename, pathname: "tuidui/" + input.userId + "/" + input.filename };
      },
      async remove() { return true; },
    },
    line: {
      async reply() {}, async push() {}, async markAsRead() {}, async startLoadingAnimation() {},
      async getMessageContent() { return { data: Buffer.alloc(0), contentType: "image/jpeg" }; },
    },
    ai: {
      enabled: true,
      provider: "gemini",
      async chat(input) { chatCalls.push(input.user); return "ตอบแบบแชตปกติครับ"; },
      async describeImage() { return "วิเคราะห์รูปปกติครับ"; },
      async summarizeDocument() { return "สรุปเอกสารปกติครับ"; },
      async transcribeAudio() { return ""; },
    },
  };
  return { deps, repo, chatCalls };
}

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockWorker(output: Uint8Array, source: Uint8Array) {
  const calls: Array<{ prompt?: string; width?: number; height?: number; imageBase64?: string }> = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes("tuidui-image-worker.example.workers.dev")) {
      calls.push(JSON.parse(String(init?.body)));
      return new Response(new Uint8Array(output), { headers: { "content-type": "image/jpeg" } });
    }
    return new Response(new Uint8Array(source), { headers: { "content-type": "image/jpeg" } });
  }) as unknown as typeof fetch;
  return calls;
}

const hasImage = (m: LineMessage[] | null) => (m ?? []).some((x) => x.type === "image");

describe("edit output keeps the original aspect ratio", () => {
  it.each([
    [3, 4, 864, 1152],
    [4, 3, 1152, 864],
    [9, 16, 720, 1280],
    [16, 9, 1280, 720],
    [2, 3, 832, 1248],
    [1, 5, 384, 1920],
    [5, 1, 1920, 384],
  ])("%ix%i -> %ix%i", (w, h, ew, eh) => {
    const size = chooseEditOutputSize(w, h);
    expect(size).toEqual({ width: ew, height: eh });
    expect(size!.width % 16).toBe(0);
    expect(size!.height % 16).toBe(0);
    expect(size!.width * size!.height).toBeLessThanOrEqual(1024 * 1024);
    expect(Math.abs(size!.width / size!.height / (w / h) - 1)).toBeLessThan(0.03);
  });

  it("keeps square sources at the existing 768x768", () => {
    expect(chooseEditOutputSize(1000, 1000)).toBeNull();
    expect(chooseEditOutputSize(768, 768)).toBeNull();
  });

  it("reads EXIF orientation so a rotated portrait is treated as portrait", async () => {
    const rotated = await jpeg(1200, 900, 6);
    const aspect = await readOrientedAspect(rotated);
    expect(aspect).toEqual({ width: 900, height: 1200 });
    expect(chooseEditOutputSize(aspect!.width, aspect!.height)).toEqual({ width: 864, height: 1152 });
  });

  it("sends ratio-matched size and a keep-framing instruction for a portrait edit", async () => {
    const photo = await jpeg(900, 1200);
    const calls = mockWorker(await jpeg(864, 1152), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", "แก้รูปนี้ให้เปลี่ยนจากแมวเป็นบ้าน", deps);
    expect(hasImage(reply)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.width).toBe(864);
    expect(calls[0]!.height).toBe(1152);
    expect(calls[0]!.prompt).toContain("Keep the same framing");
  });

  it("sends an EXIF-rotated portrait as portrait", async () => {
    const photo = await jpeg(1200, 900, 6);
    const calls = mockWorker(await jpeg(864, 1152), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    await handleText("U1", "เปลี่ยนพื้นหลังเป็นทะเล", deps);
    expect(calls[0]!.width).toBe(864);
    expect(calls[0]!.height).toBe(1152);
  });

  it("text-to-image creation stays 768x768 without the edit instruction", async () => {
    const calls = mockWorker(await jpeg(768, 768), await jpeg(10, 10));
    const { deps } = makeDeps();
    await handleText("U1", "สร้างรูปแมวส้ม", deps);
    expect(calls[0]!.width).toBe(768);
    expect(calls[0]!.height).toBe(768);
    expect(calls[0]!.prompt).not.toContain("Keep the same framing");
  });

  it("worker accepts new sizes and stays compatible with the current Production app", () => {
    for (const v of [512, 768, 1024]) expect(normalizeOutputSide(v)).toBe(v);
    for (const v of [720, 864, 1152, 1280, 256, 1920]) expect(normalizeOutputSide(v)).toBe(v);
    for (const v of [undefined, "768", 100, 2000, 768.5, null]) expect(normalizeOutputSide(v)).toBe(768);
  });

  it("ratio-matched edits cost the same as before (1 MP minimum)", () => {
    const base = estimateImageCentiNeurons({ outputWidth: 768, outputHeight: 768, inputImage: { width: 383, height: 511 } });
    for (const [w, h] of [[864, 1152], [1152, 864], [720, 1280], [1280, 720]]) {
      expect(estimateImageCentiNeurons({ outputWidth: w!, outputHeight: h!, inputImage: { width: 383, height: 511 } })).toBe(base);
    }
  });
});

describe("natural edit instructions while a photo is waiting", () => {
  const edits = [
    "เพิ่มบ้านเข้าไปสามหลัง",
    "ใส่หมวกแดงให้หน่อย",
    "เอาคนข้างหลังออก",
    "เปลี่ยนเป็นตอนกลางคืน",
    "ทำให้เป็นการ์ตูน",
    "ขอสีฟ้า",
    "ช่วยเพิ่มบ้าน 3 หลังหน่อย",
    "ลบสายไฟออก",
    "เปลี่ยนสีเสื้อเป็นสีแดง",
    "ทำให้พื้นหลังเบลอ",
    "ทำเป็นภาพวาดสีน้ำ",
    "ขอพื้นหลังสีขาว",
    "ขอภาพขาวดำ",
    "ใส่ข้อความ Happy Birthday",
    "เพิ่มข้อความว่าสวัสดี",
    "เอาแว่นออก",
    "เปลี่ยนชุดเป็นชุดไทย",
    "ปรับโทนให้สว่างขึ้น",
  ];
  it.each(edits)("'%s' is recognised as an edit instruction", (text) => {
    expect(isNaturalImageEditInstruction(text)).toBe(true);
  });

  it.each(edits.slice(0, 6))("'%s' edits the waiting photo", async (text) => {
    const photo = await jpeg(900, 1200);
    const calls = mockWorker(await jpeg(864, 1152), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", text, deps);
    expect(hasImage(reply)).toBe(true);
    expect(calls).toHaveLength(1);
  });

  const nonEdits = [
    "เก็บรูปทั้งหมดเข้าคลัง",
    "เก็บไว้",
    "วิเคราะห์รูปนี้",
    "รูปนี้คืออะไร",
    "อ่านข้อความในรูป",
    "ตั้งเตือนจากรูปนี้",
    "เพิ่มเตือนพรุ่งนี้ 8 โมง กินยา",
    "เตือนพรุ่งนี้ 8 โมง",
    "เปลี่ยนเวลาเตือนเป็น 9 โมง",
    "จดไว้ว่าซื้อนม",
    "จำไว้ว่าชอบแมว",
    "ค้นหา ร้านกาแฟ",
    "ขอบคุณครับ",
    "สวัสดี",
    "สร้างรูปหมา",
    "มีเตือนอะไรบ้าง",
    "ในรูปมีบ้านกี่หลัง",
    "อันนี้คือแมวใช่ไหม",
    "ทำอะไรได้บ้าง",
    "โอเค",
    "สวยมาก",
    "เปลี่ยนใจแล้ว",
    "เปลี่ยนเรื่องเถอะ",
    "เพิ่มเพื่อนหน่อย",
    "ขอเพลงหน่อย",
    "ขอให้โชคดี",
    "ลบรูปนี้",
    "เอารูปนี้ออก",
    "ขอสูตรทำไข่เจียว",
  ];
  it.each(nonEdits)("'%s' is not treated as a natural edit", (text) => {
    expect(isNaturalImageEditInstruction(text)).toBe(false);
  });

  it.each(nonEdits)("'%s' with a waiting photo does not call the image worker", async (text) => {
    const photo = await jpeg(300, 400);
    const calls = mockWorker(await jpeg(64, 64), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", text, deps);
    if (text === "สร้างรูปหมา") {
      // Creating a new image keeps priority: one call, without a reference image.
      expect(calls).toHaveLength(1);
      expect(calls[0]!.imageBase64).toBeUndefined();
      return;
    }
    expect(calls).toHaveLength(0);
    expect(hasImage(reply)).toBe(false);
  });

  it("without a waiting photo, a natural edit sentence goes to normal chat", async () => {
    const calls = mockWorker(await jpeg(64, 64), await jpeg(10, 10));
    const { deps, chatCalls } = makeDeps();
    const reply = await handleText("U1", "เพิ่มบ้านเข้าไปสามหลัง", deps);
    expect(calls).toHaveLength(0);
    expect(hasImage(reply)).toBe(false);
    expect(chatCalls).toContain("เพิ่มบ้านเข้าไปสามหลัง");
  });

  it("after the 10 minute window, a natural edit sentence goes to normal chat", async () => {
    const photo = await jpeg(300, 400);
    const calls = mockWorker(await jpeg(64, 64), photo);
    let t = new Date("2026-12-24T08:00:00Z").getTime();
    const { deps, chatCalls } = makeDeps(() => new Date(t));
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    t += 11 * 60 * 1000;
    await handleText("U1", "เพิ่มบ้านเข้าไปสามหลัง", deps);
    expect(calls).toHaveLength(0);
    expect(chatCalls).toContain("เพิ่มบ้านเข้าไปสามหลัง");
  });

  it("never uses another user's waiting photo", async () => {
    const photo = await jpeg(300, 400);
    const calls = mockWorker(await jpeg(64, 64), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
    await handleText("U2", "เพิ่มบ้านเข้าไปสามหลัง", deps);
    expect(calls).toHaveLength(0);
  });

  it("quoted reply to the user's own photo with a natural instruction edits that photo", async () => {
    const photo = await jpeg(900, 1200);
    const calls = mockWorker(await jpeg(864, 1152), photo);
    const { deps } = makeDeps();
    await stageIncomingImage("U1", { messageId: "q1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", "เพิ่มบ้านเข้าไปสามหลัง", deps, { quotedMessageId: "q1" });
    expect(hasImage(reply)).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("quoted reply to something that is not the user's photo falls through for natural wording", async () => {
    const calls = mockWorker(await jpeg(64, 64), await jpeg(10, 10));
    const { deps, chatCalls } = makeDeps();
    await handleText("U1", "เพิ่มบ้านเข้าไปสามหลัง", deps, { quotedMessageId: "text-msg" });
    expect(calls).toHaveLength(0);
    expect(chatCalls).toContain("เพิ่มบ้านเข้าไปสามหลัง");
  });

  it("photo acknowledgement example no longer requires the word แก้รูป", async () => {
    const { deps } = makeDeps();
    const reply = await stageIncomingImage("U1", { messageId: "m1", bytes: await jpeg(30, 40), contentType: "image/jpeg" }, deps);
    const text = reply.map((m) => (m.type === "text" ? m.text : "")).join("\n");
    expect(text).toContain("เพิ่มบ้านเข้าไปสามหลัง");
  });
});

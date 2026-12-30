import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleText } from "@/src/bot/handle";
import { stageIncomingImage } from "@/src/bot/image-pending";
import type { BotDeps } from "@/src/bot/types";
import { loadConfig } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import type { LineMessage } from "@/src/line/types";

const WORKER = "https://tuidui-image-worker.example.workers.dev";

async function jpeg(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 180, g: 120, b: 60 } } }).jpeg().toBuffer());
}

export function makeDeps(describeCalls: string[] = []) {
  const repo = new MemoryRepository();
  const deps: BotDeps = {
    config: loadConfig({ IMAGE_WORKER_URL: WORKER, IMAGE_WORKER_SECRET: "0123456789abcdef0123456789abcdef" }),
    repo,
    now: () => new Date("2026-12-24T12:40:00Z"),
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
      async chat() { return "ตอบแบบแชตปกติครับ"; },
      async describeImage(input) { describeCalls.push(input.prompt ?? ""); return "ผลวิเคราะห์รูปครับ"; },
      async summarizeDocument() { return "สรุปเอกสารปกติครับ"; },
      async transcribeAudio() { return ""; },
    },
  };
  return { deps, repo };
}

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

export function mockWorker(output: Uint8Array, source: Uint8Array) {
  const calls: Array<{ prompt?: string; imageBase64?: string }> = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes("tuidui-image-worker.example.workers.dev")) {
      calls.push(JSON.parse(String(init?.body)));
      return new Response(new Uint8Array(output), { headers: { "content-type": "image/jpeg" } });
    }
    return new Response(new Uint8Array(source), { headers: { "content-type": "image/jpeg" } });
  }) as unknown as typeof fetch;
  return calls;
}

export const textOf = (m: LineMessage[] | null) => (m ?? []).filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("\n");
export const hasImage = (m: LineMessage[] | null) => (m ?? []).some((x) => x.type === "image");

export async function withWaitingPhoto(text: string) {
  const photo = await jpeg(1500, 1000);
  const calls = mockWorker(await jpeg(1248, 832), photo);
  const describeCalls: string[] = [];
  const { deps } = makeDeps(describeCalls);
  await stageIncomingImage("U1", { messageId: "m1", bytes: photo, contentType: "image/jpeg" }, deps);
  const reply = await handleText("U1", text, deps);
  return { reply, calls, describeCalls };
}

describe("edit wording that mentions the photo", () => {
  it("edits when the instruction says ในรูป", async () => {
    const { reply, calls, describeCalls } = await withWaitingPhoto("เปลี่ยนผู้ชายในรูปให้เป็นหุ่นยนต์");
    expect(calls).toHaveLength(1);
    expect(describeCalls).toHaveLength(0);
    expect(hasImage(reply)).toBe(true);
  });
});

describe("phrase table while a photo is waiting", () => {
  const edits = [
    "เปลี่ยนผู้ชายในรูปให้เป็นหุ่นยนต์",
    "เปลี่ยนผู้ชายทางด้านขวาให้เป็นหุ่นยนต์",
    "เพิ่มบ้านเข้าไปสามหลัง",
    "ใส่หมวกแดงให้หน่อย",
    "เอาคนข้างหลังออก",
    "เอาคนข้างหลังออกหน่อย",
    "เปลี่ยนเป็นตอนกลางคืน",
    "ทำให้เป็นกลางคืน",
    "ทำให้เป็นการ์ตูน",
    "ขอสีฟ้า",
    "พื้นหลังเป็นทะเลหน่อย",
    "พื้นหลังเป็นทะเล",
    "ฉากหลังเป็นชายหาดที",
    "ให้ผู้ชายใส่หมวก",
    "ให้ผู้หญิงใส่แว่นกันแดดหน่อย",
    "ขอเป็นสไตล์การ์ตูน",
    "ขอเป็นภาพวาดสีน้ำ",
    "ช่วยเปลี่ยนสีเสื้อในรูปเป็นสีแดง",
    "ช่วยในรูปเปลี่ยนท้องฟ้าเป็นสีส้ม",
    "คนในรูปใส่หมวกให้หน่อย",
    "ผู้ชายในรูปเปลี่ยนเป็นหุ่นยนต์",
    "ลบคนข้างหลังในรูปออก",
    "ทำให้พื้นหลังในรูปเบลอ",
    "เปลี่ยน รูปนี้ เป็นขาวดำ",
    "ปรับ แสง ใน รูป ให้ สว่าง ขึ้น",
    "เปลียนสีเสื้อเป็นสีฟ้า",
    "เปลื่ยนพื้นหลังเป็นทะเล",
    "ใส่ หมวก ให้ ผู้ชาย หน่อย",
    "ช่วยลบสายไฟออกที",
    "ตัดคนด้านซ้ายออก",
    "เปลี่ยนชุดเป็นชุดไทยให้หน่อยค่า",
    "อยากให้พื้นหลังเป็นหิมะ",
    "ทำให้รูปนี้เป็นการ์ตูน",
    "เปลี่ยนรูปนี้ให้เป็นตอนกลางคืน",
    "ขอพื้นหลังสีขาว",
    "ใส่ข้อความ Happy Birthday",
  ];
  it.each(edits)("edit: %s", async (text) => {
    const { reply, calls, describeCalls } = await withWaitingPhoto(text);
    expect(calls.length).toBe(1);
    expect(calls[0]!.imageBase64).toBeDefined();
    expect(describeCalls).toHaveLength(0);
    expect(hasImage(reply)).toBe(true);
  });

  const nonEdits = [
    "ในรูปมีอะไร",
    "อ่านข้อความในรูป",
    "แปลข้อความในรูป",
    "วิเคราะห์รูปนี้",
    "ช่วยวิเคราะห์รูปนี้หน่อย",
    "คนในรูปใส่เสื้อสีอะไร",
    "เปลี่ยนหน่วยในรูปเป็นบาทได้เท่าไหร่",
    "รูปนี้คืออะไร",
    "ในรูปเป็นที่ไหน",
    "รูปนี้ถ่ายที่ไหน",
    "ในรูปมีกี่คน",
    "ผู้ชายในรูปคือใคร",
    "อ่านป้ายในรูปให้หน่อย",
    "สรุปรูปนี้",
    "อธิบายรูปนี้",
    "เก็บรูปทั้งหมดเข้าคลัง",
    "เก็บไว้",
    "เก็บรูปนี้เข้าคลัง",
    "ตั้งเตือนจากรูปนี้",
    "เพิ่มเตือนพรุ่งนี้ 8 โมง กินยา",
    "เปลี่ยนเวลาเตือนเป็น 9 โมง",
    "จดไว้ว่าซื้อนม",
    "จำไว้ว่าชอบแมว",
    "ค้นหา ร้านกาแฟ",
    "ขอบคุณครับ",
    "สวัสดี",
    "สร้างรูปหมา",
    "โอเค",
    "สวยมาก",
    "เปลี่ยนใจแล้ว",
    "ขอเพลงหน่อย",
    "ลบรูปนี้",
    "ให้ดูหน่อยในรูปมีอะไรบ้าง",
    "พื้นหลังเป็นสีอะไร",
  ];
  it.each(nonEdits)("not edit: %s", async (text) => {
    const { calls } = await withWaitingPhoto(text);
    if (text === "สร้างรูปหมา") {
      expect(calls).toHaveLength(1);
      expect(calls[0]!.imageBase64).toBeUndefined();
      return;
    }
    expect(calls.filter((c) => c.imageBase64)).toHaveLength(0);
  });
});

describe("analysis reply and safety net", () => {
  it("analysis reply uses a real line break, not a literal backslash-n", async () => {
    const { reply, describeCalls } = await withWaitingPhoto("ในรูปมีอะไร");
    expect(describeCalls).toHaveLength(1);
    const text = textOf(reply);
    expect(text).toContain("วิเคราะห์รูปให้แล้ว");
    expect(text).toContain("\n");
    expect(text).not.toContain("\\n");
  });

  it("analysis prompt tells the model not to claim it cannot edit photos", async () => {
    const { describeCalls } = await withWaitingPhoto("อ่านข้อความในรูป");
    expect(describeCalls[0]).toContain("ห้ามบอกว่าแก้รูปไม่ได้");
    expect(describeCalls[0]).not.toContain("\\n");
  });

  it("quoted reply to the user's own photo with an ในรูป edit instruction edits it", async () => {
    const photo = await jpeg(1500, 1000);
    const calls = mockWorker(await jpeg(1248, 832), photo);
    const describeCalls: string[] = [];
    const { deps } = makeDeps(describeCalls);
    await stageIncomingImage("U1", { messageId: "q1", bytes: photo, contentType: "image/jpeg" }, deps);
    const reply = await handleText("U1", "เปลี่ยนผู้ชายในรูปให้เป็นหุ่นยนต์", deps, { quotedMessageId: "q1" });
    expect(calls).toHaveLength(1);
    expect(describeCalls).toHaveLength(0);
    expect(hasImage(reply)).toBe(true);
  });

  it("without a waiting photo, an ในรูป edit sentence is not sent to the image worker", async () => {
    const calls = mockWorker(await jpeg(64, 64), await jpeg(10, 10));
    const { deps } = makeDeps();
    await handleText("U1", "เปลี่ยนผู้ชายในรูปให้เป็นหุ่นยนต์", deps);
    expect(calls).toHaveLength(0);
  });
});

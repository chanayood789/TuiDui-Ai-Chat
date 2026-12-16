import { describe, expect, it } from "vitest";
import { handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { classifyImageFollowUp, IMAGE_REMIND_PROMPT, shouldSearchImageFacts } from "@/src/bot/image-pending";
import type { LineTextMessage } from "@/src/line/types";
import { createTestDeps, plain } from "./helpers";

function postbackData(message: LineTextMessage | undefined): string[] {
  return (message?.quickReply?.items ?? []).map((item) => (item.action.type === "postback" ? item.action.data : item.action.type));
}

async function stage(ctx: ReturnType<typeof createTestDeps>, messageId: string, bytes = Buffer.from([1, 2, 3, 4])) {
  ctx.line.contents.set(messageId, { data: bytes, contentType: "image/jpeg" });
  ctx.deps.files = {
    async save(input) {
      return { stored: true, url: null, pathname: `tuidui/U1/${input.filename}` };
    },
  };
  return handleImage("U1", { messageId, bytes, contentType: "image/jpeg" }, ctx.deps);
}

describe("LINE image confirmation flow", () => {
  it("stages the image and asks before adding it to the vault", async () => {
    const ctx = createTestDeps();
    const asked = await stage(ctx, "img1");
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(0);
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img1");
    expect(plain(asked)).toContain("ได้รับรูปแล้ว");
    expect(plain(asked)).not.toContain("https://");
    expect(plain(asked)).toContain("เก็บรูปทั้งหมด");
    const message = asked[0];
    expect(message?.type).toBe("text");
    if (message?.type === "text") {
      expect(postbackData(message)).toEqual([
        "action=img_save&mid=img1",
        "action=img_analyze&mid=img1",
      ]);
    }
  });

  it("does not claim success or create a vault record when R2 upload fails", async () => {
    const ctx = createTestDeps();
    ctx.deps.files = { async save() { return { stored: false, url: null, pathname: null }; } };
    const response = await handleImage("U1", { messageId: "img-fail", bytes: Buffer.from([1]), contentType: "image/jpeg" }, ctx.deps);
    expect(plain(response)).toContain("รับรูปไว้ชั่วคราวไม่สำเร็จ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
  });

  it("keeps multiple recent images staged and saves the requested count together", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "img1", Buffer.from([1, 2, 3]));
    ctx.setNow(new Date(ctx.deps.now().getTime() + 1000));
    await stage(ctx, "img2", Buffer.from([4, 5, 6]));
    expect((await ctx.repo.listPendingImages("U1", 10)).map((image) => image.lineMessageId)).toEqual(["img2", "img1"]);
    expect((await ctx.repo.getPendingImageByMessage("U1", "img1"))?.lineMessageId).toBe("img1");
    const saved = await handleText("U1", "ให้เก็บรูป 2 รูปเมื่อกี้เข้าคลังให้หน่อย", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย 2 รูป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(2);
    expect(await ctx.repo.listPendingImages("U1", 10)).toHaveLength(0);
  });

  it("saves every staged image when the user says 'เก็บทั้งหมด'", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "all-1", Buffer.from([1, 2, 3]));
    ctx.setNow(new Date(ctx.deps.now().getTime() + 1000));
    await stage(ctx, "all-2", Buffer.from([4, 5, 6]));
    const saved = await handleText("U1", "เก็บทั้งหมด", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย 2 รูป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(2);
    expect(await ctx.repo.listPendingImages("U1", 10)).toHaveLength(0);
  });

  it("saves every staged image when the user says only 'เก็บเข้าคลัง'", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "batch-1", Buffer.from([1, 2, 3]));
    ctx.setNow(new Date(ctx.deps.now().getTime() + 1000));
    await stage(ctx, "batch-2", Buffer.from([4, 5, 6]));
    const saved = await handleText("U1", "เก็บเข้าคลัง", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย 2 รูป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(2);
    expect(await ctx.repo.listPendingImages("U1", 10)).toHaveLength(0);
  });

  it("still saves only the newest image when the user explicitly says 'รูปนี้'", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "single-1", Buffer.from([1, 2, 3]));
    ctx.setNow(new Date(ctx.deps.now().getTime() + 1000));
    await stage(ctx, "single-2", Buffer.from([4, 5, 6]));
    const saved = await handleText("U1", "เก็บรูปนี้เข้าคลัง", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย 1 รูป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
    expect((await ctx.repo.listPendingImages("U1", 10)).map((image) => image.lineMessageId)).toEqual(["single-1"]);
  });

  it("can clear one staged image without deleting the others", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "img1");
    ctx.setNow(new Date(ctx.deps.now().getTime() + 1000));
    await stage(ctx, "img2");
    await ctx.repo.clearPendingImage("U1", "img2");
    expect((await ctx.repo.listPendingImages("U1", 10)).map((image) => image.lineMessageId)).toEqual(["img1"]);
  });

  it("does not claim that an image was saved when no staged image exists", async () => {
    const ctx = createTestDeps();
    const reply = await handleText("U1", "เก็บรูป 2 รูปเมื่อกี้เข้าคลังให้หน่อย", ctx.deps);
    expect(plain(reply)).toContain("ไม่มีรูปที่รอเก็บเข้าคลัง");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("labels the per-image save action explicitly as saving only this image", async () => {
    const ctx = createTestDeps();
    const messages = await stage(ctx, "img-specific");
    const serialized = JSON.stringify(messages);
    expect(serialized).toContain("เก็บรูปนี้เข้าคลัง");
    expect(serialized).not.toContain('"label":"เก็บเข้าคลัง"');
  });

  it("adds an image to the vault only after the user chooses save", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "img1");
    const saved = await handleText("U1", "เก็บไว้ในคลัง", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
  });

  it("analyzes the image without adding it to the vault", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async (input) => {
      expect(input.webSearch).toBe(false);
      return "นี่คือใบเสร็จค่าไฟ";
    };
    await stage(ctx, "img1");
    const analyzed = await handlePostback("U1", "action=img_analyze&mid=img1", ctx.deps);
    expect(plain(analyzed)).toContain("วิเคราะห์รูปให้แล้ว");
    expect(plain(analyzed)).toContain("ใบเสร็จค่าไฟ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
  });

  it("can still create a reminder from a staged image without saving it to the vault", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async (input) => {
      expect(input.prompt).toBe(IMAGE_REMIND_PROMPT);
      return "ช่วยเตือนพรุ่งนี้เช้าไปหาหมอ";
    };
    await stage(ctx, "img1");
    const reminded = await handlePostback("U1", "action=img_remind&mid=img1", ctx.deps);
    expect(plain(reminded)).toContain("ไปหาหมอ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.listReminders("U1"))[0]?.text).toBe("ไปหาหมอ");
  });

  it("clears the staged image without creating a vault record", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "img1");
    const dismissed = await handlePostback("U1", "action=img_dismiss&mid=img1", ctx.deps);
    expect(plain(dismissed)).toContain("ยังไม่ได้ถูกเก็บเข้าคลัง");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("searches the web for image questions that ask for factual place or brand identification", () => {
    expect(shouldSearchImageFacts("รูปนี้ถ่ายที่ประเทศอะไร")).toBe(true);
    expect(shouldSearchImageFacts("ร้าน Mrs. Fields มีสาขาในไทยไหม")).toBe(true);
    expect(shouldSearchImageFacts("ช่วยดูว่าป้ายร้านนี้เป็นแบรนด์อะไร")).toBe(true);
    expect(shouldSearchImageFacts("ช่วยอ่านตัวเลขในภาพ")).toBe(false);
    expect(shouldSearchImageFacts(undefined)).toBe(false);
  });

  it("passes web verification on when the user asks where an image was taken", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async (input) => {
      expect(input.webSearch).toBe(true);
      return "ยังยืนยันประเทศจากภาพไม่ได้";
    };
    await stage(ctx, "img-location");
    const analyzed = await handleText("U1", "รูปนี้ถ่ายที่ประเทศอะไร", ctx.deps);
    expect(plain(analyzed)).toContain("ยังยืนยันประเทศจากภาพไม่ได้");
  });

  it("classifies natural follow-up phrases", () => {
    expect(classifyImageFollowUp("วิเคราะห์รูปนี้")).toBe("analyze");
    expect(classifyImageFollowUp("ตั้งเตือนจากรูป")).toBe("remind");
    expect(classifyImageFollowUp("เก็บไว้ในคลัง")).toBe("save");
    expect(classifyImageFollowUp("เก็บเข้าคลัง")).toBe("save");
    expect(classifyImageFollowUp("เก็บทั้งหมด")).toBe("save");
    expect(classifyImageFollowUp("เก็บทุกรูป")).toBe("save");
    expect(classifyImageFollowUp("ไม่เก็บ / แค่ส่งดู")).toBe("dismiss");
    expect(classifyImageFollowUp("มีเตือนอะไรบ้าง")).toBeNull();
    expect(classifyImageFollowUp("ร้านนี้อยู่ประเทศไหน")).toBe("analyze");
    expect(classifyImageFollowUp("แบรนด์นี้มีสาขาในไทยไหม")).toBe("analyze");
  });
});

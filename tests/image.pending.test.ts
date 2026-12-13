import { describe, expect, it } from "vitest";
import { handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { classifyImageFollowUp, IMAGE_REMIND_PROMPT } from "@/src/bot/image-pending";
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

describe("automatic LINE image archive", () => {
  it("stages the image and asks before adding it to the vault", async () => {
    const ctx = createTestDeps();
    const asked = await stage(ctx, "img1");
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(0);
    expect(assets[0]).toMatchObject({
      kind: "image",
      title: "รูปภาพจาก LINE",
      filename: "image-img1.jpg",
      blobPathname: "tuidui/U1/image-img1.jpg",
      lineMessageId: "img1",
    });
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img1");
    expect(plain(asked)).toContain("ได้รับรูปแล้ว");
    expect(plain(asked)).not.toContain("https://");
    expect(plain(asked)).toContain("ต้องการให้ทำอะไรกับรูปนี้");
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
    expect(plain(response)).toContain("ยังเก็บรูปเข้าคลังไม่สำเร็จ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
  });

  it("adds an image to the vault only after the user chooses save", async () => {
    const ctx = createTestDeps();
    await stage(ctx, "img1");
    const saved = await handleText("U1", "เก็บไว้ในคลัง", ctx.deps);
    expect(plain(saved)).toContain("เก็บรูปเข้าคลังเรียบร้อย");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("analyzes the image without adding it to the vault", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async () => "นี่คือใบเสร็จค่าไฟ";
    await stage(ctx, "img1");
    const analyzed = await handlePostback("U1", "action=img_analyze&mid=img1", ctx.deps);
    expect(plain(analyzed)).toContain("วิเคราะห์รูปให้แล้ว");
    expect(plain(analyzed)).toContain("ใบเสร็จค่าไฟ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("creates a reminder from the image while retaining the image in the vault", async () => {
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
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
  });

  it("classifies natural follow-up phrases", () => {
    expect(classifyImageFollowUp("วิเคราะห์รูปนี้")).toBe("analyze");
    expect(classifyImageFollowUp("ตั้งเตือนจากรูป")).toBe("remind");
    expect(classifyImageFollowUp("เก็บไว้ในคลัง")).toBe("save");
    expect(classifyImageFollowUp("ไม่เก็บ / แค่ส่งดู")).toBe("dismiss");
    expect(classifyImageFollowUp("มีเตือนอะไรบ้าง")).toBeNull();
  });
});

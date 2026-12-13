import { describe, expect, it } from "vitest";
import { handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { classifyImageFollowUp, IMAGE_ANALYZE_PROMPT, IMAGE_FOLLOWUP_MS, IMAGE_REMIND_PROMPT } from "@/src/bot/image-pending";
import type { LineTextMessage } from "@/src/line/types";
import { createTestDeps, plain } from "./helpers";

function postbackData(message: LineTextMessage | undefined): string[] {
  return (message?.quickReply?.items ?? []).map((item) => (item.action.type === "postback" ? item.action.data : item.action.type));
}

async function stage(ctx: ReturnType<typeof createTestDeps>, messageId: string, bytes = Buffer.from([1, 2, 3, 4])) {
  ctx.line.contents.set(messageId, { data: bytes, contentType: "image/jpeg" });
  return handleImage("U1", { messageId, bytes, contentType: "image/jpeg" }, ctx.deps);
}

describe("ask before saving a LINE image", () => {
  it("classifies save, analyze, remind, and dismiss phrases without grabbing commands", () => {
    expect(classifyImageFollowUp("เก็บไว้ในคลัง")).toBe("save");
    expect(classifyImageFollowUp("เก็บเลย")).toBe("save");
    expect(classifyImageFollowUp("บันทึก")).toBe("save");
    expect(classifyImageFollowUp("วิเคราะห์")).toBe("analyze");
    expect(classifyImageFollowUp("อ่านให้หน่อย")).toBe("analyze");
    expect(classifyImageFollowUp("แปลให้หน่อย")).toBe("analyze");
    expect(classifyImageFollowUp("รูปนี้คืออะไร")).toBe("analyze");
    expect(classifyImageFollowUp("แปลข้อความในรูปให้หน่อย")).toBe("analyze");
    expect(classifyImageFollowUp("ตั้งเตือนจากรูป")).toBe("remind");
    expect(classifyImageFollowUp("ไม่เก็บ / แค่ส่งดู")).toBe("dismiss");
    expect(classifyImageFollowUp("มีเตือนอะไรบ้าง")).toBeNull();
    expect(classifyImageFollowUp("/help")).toBeNull();
    expect(classifyImageFollowUp("เตือนกินน้ำอีก 5 นาที")).toBeNull();
    expect(classifyImageFollowUp("จดไว้ว่า รหัสตู้ 1234")).toBeNull();
  });

  it("does not save on receipt and offers the four actions", async () => {
    const ctx = createTestDeps();
    let described = 0;
    ctx.enableAi();
    ctx.deps.ai.describeImage = async () => {
      described += 1;
      return "ไม่ควรอ่านตอนรับรูป";
    };
    const asked = await stage(ctx, "img1");
    expect(described).toBe(0);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img1");
    const message = asked[0];
    expect(message?.type).toBe("text");
    if (message?.type === "text") {
      expect(message.text).toContain("ค่ะ");
      expect(postbackData(message)).toEqual([
        "action=img_save&mid=img1",
        "action=img_analyze&mid=img1",
        "action=img_remind&mid=img1",
        "action=img_dismiss&mid=img1",
      ]);
      expect(message.quickReply?.items.every((item) => item.action.type === "postback" && item.action.label.length <= 20)).toBe(true);
    }
  });

  it("asks in bestie voice when that tone is active", async () => {
    const ctx = createTestDeps();
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    await ctx.repo.updateProfile("U1", { tone: "bestie", nickname: "แป้ง" });
    const asked = await stage(ctx, "img1");
    expect(plain(asked)).toContain("แป้ง");
    expect(plain(asked)).toContain("กู");
    expect(plain(asked)).not.toContain("ค่ะ");
  });

  it("saves once from the button and ignores a second tap", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    let calls = 0;
    ctx.deps.ai.describeImage = async (input) => {
      calls += 1;
      expect(Array.from(input.bytes)).toEqual([1, 2, 3, 4]);
      return "สรุปรูป: ใบเสร็จค่าไฟ";
    };
    await stage(ctx, "img1");
    const first = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    const second = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    expect(plain(first)).toContain("เข้าคลังแล้ว");
    expect(plain(first)).toContain("ใบเสร็จ");
    expect(plain(second)).toContain("ไม่ได้บันทึกซ้ำ");
    expect(calls).toBe(1);
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(1);
    expect(assets[0]?.lineMessageId).toBe("img1");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
  });

  it("analyzes without saving, then can save from the follow-up", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    const prompts: string[] = [];
    ctx.deps.ai.describeImage = async (input) => {
      prompts.push(input.prompt ?? "");
      return input.prompt?.includes("ใบเสร็จ") ? "นี่คือใบเสร็จค่าไฟ" : "สรุปรูปทั่วไป";
    };
    await stage(ctx, "img1");
    const analyzed = await handlePostback("U1", "action=img_analyze&mid=img1", ctx.deps);
    expect(plain(analyzed)).toContain("ยังไม่ได้เก็บ");
    expect(plain(analyzed)).toContain("สรุปรูปทั่วไป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img1");
    const message = analyzed[0];
    if (message?.type === "text") expect(postbackData(message)[0]).toBe("action=img_save&mid=img1");

    const custom = await handleText("U1", "แปลข้อความในรูปให้หน่อยว่าเป็นใบเสร็จไหม", ctx.deps);
    expect(plain(custom)).toContain("ใบเสร็จค่าไฟ");
    expect(prompts.some((prompt) => prompt.includes("แปลข้อความในรูปให้หน่อยว่าเป็นใบเสร็จไหม"))).toBe(true);
    expect(prompts.some((prompt) => prompt.startsWith(IMAGE_ANALYZE_PROMPT))).toBe(true);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);

    const saved = await handleText("U1", "เก็บไว้ในคลัง", ctx.deps);
    expect(plain(saved)).toContain("เข้าคลังแล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
  });

  it("creates a reminder from the image without a vault note, or asks when no time is found", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async (input) => {
      expect(input.prompt).toContain("ไม่มีนัด");
      expect(input.prompt).toBe(IMAGE_REMIND_PROMPT);
      return "ช่วยเตือนพรุ่งนี้เช้าไปหาหมอ";
    };
    await stage(ctx, "img1");
    const reminded = await handlePostback("U1", "action=img_remind&mid=img1", ctx.deps);
    expect(plain(reminded)).toContain("ไปหาหมอ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(await ctx.repo.listMemories("U1")).toHaveLength(0);
    const reminders = await ctx.repo.listReminders("U1");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.text).toBe("ไปหาหมอ");

    ctx.deps.ai.describeImage = async () => "เตือนจ่ายค่าไฟ";
    await stage(ctx, "img2");
    const needsTime = await handleText("U1", "ตั้งเตือนจากรูป", ctx.deps);
    expect(plain(needsTime)).toContain("ยังไม่มีเวลา");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(await ctx.repo.listReminders("U1")).toHaveLength(1);

    ctx.deps.ai.describeImage = async () => "ไม่มีนัด";
    await stage(ctx, "img3");
    const none = await handlePostback("U1", "action=img_remind&mid=img3", ctx.deps);
    expect(plain(none)).toContain("ยังไม่เห็นวันนัด");
    expect(await ctx.repo.listReminders("U1")).toHaveLength(1);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("dismisses the pending image and does not save it later", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    await stage(ctx, "img1");
    const dismissed = await handlePostback("U1", "action=img_dismiss&mid=img1", ctx.deps);
    expect(plain(dismissed)).toContain("ไม่เก็บ");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    const again = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    expect(plain(again)).toContain("ไม่เจอรูปนี้แล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("replaces a pending image and keeps an old button from saving the new one", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    await stage(ctx, "img1", Buffer.from([1]));
    await stage(ctx, "img2", Buffer.from([2, 2]));
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img2");
    const stale = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    expect(plain(stale)).toContain("ไม่เจอรูปนี้แล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img2");
    let seen = 0;
    ctx.deps.ai.describeImage = async (input) => {
      seen = input.bytes.byteLength;
      return "รูปที่สอง";
    };
    const saved = await handlePostback("U1", "action=img_save&mid=img2", ctx.deps);
    expect(plain(saved)).toContain("รูปที่สอง");
    expect(seen).toBe(2);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
  });

  it("follows natural save and analyze text, and leaves unrelated commands alone", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async () => {
      throw new Error("commands must not read the pending image");
    };
    await stage(ctx, "img1");
    const listed = await handleText("U1", "มีเตือนอะไรบ้าง", ctx.deps);
    expect(plain(listed)).toContain("ยังไม่มีเตือน");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);

    await stage(ctx, "img2");
    const reminder = await handleText("U1", "เตือนกินน้ำอีก 5 นาที", ctx.deps);
    expect(plain(reminder)).toContain("กินน้ำ");
    expect(plain(reminder)).toContain("ตั้งเตือนให้แล้ว");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.listReminders("U1")).some((item) => item.text.includes("กินน้ำ"))).toBe(true);

    await stage(ctx, "img3");
    const help = await handleText("U1", "/help", ctx.deps);
    expect(plain(help)).toContain("วิธีใช้ตุ๋ยดุ้ย");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();

    ctx.deps.ai.describeImage = async (input) => (input.prompt?.includes("คำถามจากผู้ใช้") ? "อ่านว่าใบเสร็จ" : "สรุป");
    await stage(ctx, "img4");
    const note = await handleText("U1", "จดไว้ว่า รหัสตู้ 1234", ctx.deps);
    expect(plain(note)).toContain("รหัสตู้ 1234");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect((await ctx.repo.listAssets("U1")).every((asset) => asset.kind !== "image")).toBe(true);

    await stage(ctx, "img5");
    const analyzed = await handleText("U1", "อ่านให้หน่อย", ctx.deps);
    expect(plain(analyzed)).toContain("สรุป");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
    const saved = await handleText("U1", "เก็บเลย", ctx.deps);
    expect(plain(saved)).toContain("เข้าคลังแล้ว");
    expect((await ctx.repo.listAssets("U1")).filter((asset) => asset.kind === "image")).toHaveLength(1);
  });

  it("expires text follow-up after 10 minutes but still honors a later button for that image", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.ai.describeImage = async () => "ใบเสร็จ";
    await stage(ctx, "img-late");
    ctx.setNow(new Date(ctx.deps.now().getTime() + IMAGE_FOLLOWUP_MS));
    const atEdge = await handleText("U1", "เก็บเลย", ctx.deps);
    expect(plain(atEdge)).toContain("เข้าคลังแล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);

    await stage(ctx, "img-stale");
    ctx.setNow(new Date(ctx.deps.now().getTime() + IMAGE_FOLLOWUP_MS + 1));
    const late = await handleText("U1", "เก็บเลย", ctx.deps);
    expect(plain(late)).not.toContain("เข้าคลังแล้ว");
    expect(await ctx.repo.getPendingImage("U1")).toBeNull();
    expect((await ctx.repo.listAssets("U1")).filter((asset) => asset.lineMessageId === "img-stale")).toHaveLength(0);

    await stage(ctx, "img-button");
    ctx.setNow(new Date(ctx.deps.now().getTime() + 30 * 60 * 1000));
    const button = await handlePostback("U1", "action=img_save&mid=img-button", ctx.deps);
    expect(plain(button)).toContain("เข้าคลังแล้ว");
    expect((await ctx.repo.listAssets("U1")).some((asset) => asset.lineMessageId === "img-button")).toBe(true);
  });

  it("uses a stored blob when LINE content has expired, and explains when both are gone", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    ctx.deps.files = {
      provider: "vercel-blob",
      async save() {
        return { stored: true, url: "https://blob.example/a.jpg", pathname: "tuidui/U1/a.jpg", provider: "vercel-blob" };
      },
      async remove() {},
      async open() {
        return null;
      },
    };
    ctx.line.getMessageContent = async () => {
      throw new Error("expired");
    };
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      if (String(input) === "https://blob.example/a.jpg") {
        return new Response(Uint8Array.from([7, 7, 7]), { status: 200, headers: { "content-type": "image/jpeg" } });
      }
      return new Response("missing", { status: 404 });
    };
    try {
      let seen = 0;
      ctx.deps.ai.describeImage = async (input) => {
        seen = input.bytes.byteLength;
        return "จาก blob";
      };
      await stage(ctx, "img-blob");
      const saved = await handlePostback("U1", "action=img_save&mid=img-blob", ctx.deps);
      expect(plain(saved)).toContain("จาก blob");
      expect(seen).toBe(3);
      expect((await ctx.repo.listAssets("U1"))[0]?.blobUrl).toBe("https://blob.example/a.jpg");

      globalThis.fetch = async () => new Response("missing", { status: 404 });
      await stage(ctx, "img-gone", Buffer.from([9]));
      const gone = await handlePostback("U1", "action=img_analyze&mid=img-gone", ctx.deps);
      expect(plain(gone)).toContain("หมดอายุ");
      expect((await ctx.repo.listAssets("U1")).some((asset) => asset.lineMessageId === "img-gone")).toBe(false);
      expect((await ctx.repo.getPendingImage("U1"))?.lineMessageId).toBe("img-gone");
    } finally {
      globalThis.fetch = original;
    }
  });
});

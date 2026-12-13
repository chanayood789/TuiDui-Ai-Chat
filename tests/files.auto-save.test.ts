import { describe, expect, it } from "vitest";
import { handleFile } from "@/src/bot/handle";
import { createTestDeps, plain } from "./helpers";

describe("LINE file confirmation flow", () => {
  it("stages the file and waits for the user to choose save or analyze", async () => {
    const ctx = createTestDeps();
    ctx.deps.files = {
      async save(input) {
        return {
          stored: true,
          url: "https://tuidui.example/api/files/tuidui/U1/test.txt?expires=9999999999&sig=test",
          pathname: `tuidui/U1/${input.filename}`,
        };
      },
    };
    const response = await handleFile("U1", {
      messageId: "file-1",
      filename: "test.txt",
      bytes: Buffer.from("hello file"),
      contentType: "text/plain",
    }, ctx.deps);
    expect(plain(response)).toContain("ได้รับไฟล์ test.txt แล้วครับ ต้องการให้ทำอะไร");
    expect(plain(response)).not.toContain("https://");
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(0);
    expect(assets[0]).toMatchObject({
      kind: "file",
      filename: "test.txt",
      
    });
    const message = response[0];
    expect(message?.type).toBe("text");
    if (message?.type === "text") {
      expect(message.quickReply?.items.map((item) => item.action.type === "postback" ? item.action.data : item.action.type)).toEqual([
        "action=file_save",
        "action=file_analyze",
      ]);
    }
    const saved = await (await import("@/src/bot/handle")).handlePostback("U1", "action=file_save", ctx.deps);
    expect(plain(saved)).toContain("เก็บไฟล์ test.txt เข้าคลังเรียบร้อย");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
  });

  it("does not add a vault record or claim success when staging upload fails", async () => {
    const ctx = createTestDeps();
    ctx.deps.files = { async save() { return { stored: false, url: null, pathname: null }; } };
    const response = await handleFile("U1", {
      messageId: "file-fail",
      filename: "test.pdf",
      bytes: Buffer.from("%PDF-1.4"),
      contentType: "application/pdf",
    }, ctx.deps);
    expect(plain(response)).toContain("รับไฟล์ test.pdf ไว้ชั่วคราวไม่สำเร็จ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });
});

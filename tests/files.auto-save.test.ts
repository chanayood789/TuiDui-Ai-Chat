import { describe, expect, it } from "vitest";
import { handleFile } from "@/src/bot/handle";
import { createTestDeps, plain } from "./helpers";

describe("automatic LINE file archive", () => {
  it("saves the file to R2 and records its object key in the vault", async () => {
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
    expect(plain(response)).toContain("ได้รับไฟล์ test.txt และเก็บไว้ในคลังแล้ว");
    expect(plain(response)).not.toContain("https://");
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      kind: "file",
      filename: "test.txt",
      summary: "ไฟล์ที่ส่งเข้ามาทาง LINE",
      blobPathname: "tuidui/U1/test.txt",
      lineMessageId: "file-1",
    });
    const message = response[0];
    expect(message?.type).toBe("text");
    if (message?.type === "text") {
      expect(message.quickReply?.items.map((item) => item.action.type === "postback" ? item.action.data : item.action.type)).toEqual([
        `action=file_save&id=${assets[0]!.id}`,
        `action=file_analyze&id=${assets[0]!.id}`,
      ]);
    }
  });

  it("does not add a vault record or claim success when R2 upload fails", async () => {
    const ctx = createTestDeps();
    ctx.deps.files = { async save() { return { stored: false, url: null, pathname: null }; } };
    const response = await handleFile("U1", {
      messageId: "file-fail",
      filename: "test.pdf",
      bytes: Buffer.from("%PDF-1.4"),
      contentType: "application/pdf",
    }, ctx.deps);
    expect(plain(response)).toContain("ยังเก็บไฟล์ test.pdf เข้าคลังไม่สำเร็จ");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });
});

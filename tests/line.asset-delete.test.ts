import { describe, expect, it } from "vitest";
import { handleText } from "@/src/bot/handle";
import { NOW, createTestDeps, plain } from "./helpers";

describe("LINE chat asset deletion", () => {
  it("removes the R2 object before deleting the note record", async () => {
    const ctx = createTestDeps(NOW);
    const asset = await ctx.repo.addAsset({
      lineUserId: "U1",
      kind: "note",
      title: "แนบเอกสาร",
      blobPathname: "tuidui/U1/document.pdf",
    });
    const removed: string[] = [];
    ctx.deps.files.remove = async (pathname) => {
      removed.push(pathname);
      return true;
    };

    const reply = await handleText("U1", "ลบโน้ตทั้งหมด", ctx.deps);

    expect(removed).toEqual(["tuidui/U1/document.pdf"]);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(plain(reply)).toContain("ลบโน้ต 1 รายการแล้ว");
    expect(asset.id).toBeTruthy();
  });

  it("keeps the record when the R2 object cannot be deleted", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.addAsset({
      lineUserId: "U1",
      kind: "note",
      title: "เอกสารสำคัญ",
      blobPathname: "tuidui/U1/important.pdf",
    });
    ctx.deps.files.remove = async () => false;

    const reply = await handleText("U1", "ลบโน้ตทั้งหมด", ctx.deps);

    expect(await ctx.repo.listAssets("U1")).toHaveLength(1);
    expect(plain(reply)).toContain("ลบไฟล์จากพื้นที่จัดเก็บไม่สำเร็จ");
  });
});

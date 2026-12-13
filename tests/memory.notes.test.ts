import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { summaryMode } from "@/src/ai/client";
import { handleFile, handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { readDocument } from "@/src/files/extract";
import { searchScore } from "@/src/search/thai";
import { createTestDeps, plain } from "./helpers";

describe("memory and notes", () => {
  it("saves a memory and finds it in natural Thai", async () => {
    const ctx = createTestDeps();
    await handleText("U1", "จำไว้ว่า ฉันแพ้กุ้ง", ctx.deps);
    const found = await handleText("U1", "จำได้ไหมว่าฉันแพ้อะไร", ctx.deps);
    expect(plain(found)).toContain("แพ้กุ้ง");
    expect(searchScore("ฉันแพ้กุ้ง", "ฉันแพ้อะไร")).toBeGreaterThan(0);
  });

  it("saves, searches, and deletes a note", async () => {
    const ctx = createTestDeps();
    await handleText("U1", "จดไว้ว่า สูตรส้มตำโบราณของแม่ ใช้มะนาวเยอะ", ctx.deps);
    const found = await handleText("U1", "หาโน้ตส้มตำ", ctx.deps);
    expect(plain(found)).toContain("ส้มตำ");
    const removed = await handleText("U1", "ลบโน้ตส้มตำ", ctx.deps);
    expect(plain(removed)).toContain("ลบ");
    const again = await handleText("U1", "หาโน้ตส้มตำ", ctx.deps);
    expect(plain(again)).toContain("ไม่เจอ");
  });

  it("wipes all user data only after confirmation", async () => {
    const ctx = createTestDeps();
    await handleText("U1", "จำไว้ว่า ฉันแพ้กุ้ง", ctx.deps);
    await handleText("U1", "จดไว้ว่า สูตรส้มตำ", ctx.deps);
    const ask = await handleText("U1", "ลบข้อมูลทั้งหมด", ctx.deps);
    expect(plain(ask)).toContain("ยืนยัน");
    expect(await ctx.repo.listMemories("U1")).toHaveLength(1);

    await handleText("U1", "สวัสดี", ctx.deps);
    expect(await ctx.repo.listMemories("U1")).toHaveLength(1);

    await handleText("U1", "ลบข้อมูลทั้งหมด", ctx.deps);
    const wiped = await handleText("U1", "ยืนยัน", ctx.deps);
    expect(plain(wiped)).toContain("ลบข้อมูลทั้งหมดแล้ว");
    expect(await ctx.repo.listMemories("U1")).toHaveLength(0);
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
  });

  it("confirms a wipe from the postback button", async () => {
    const ctx = createTestDeps();
    await handleText("U1", "จำไว้ว่า รหัสตู้คือ 1234", ctx.deps);
    await handleText("U1", "ลบข้อมูลทั้งหมด", ctx.deps);
    const wiped = await handlePostback("U1", "a=wipe_yes", ctx.deps);
    expect(plain(wiped)).toContain("ลบข้อมูลทั้งหมดแล้ว");
    expect(await ctx.repo.listMemories("U1")).toHaveLength(0);
  });

  it("stores an image summary without blob when the token is unset, only after the user saves", async () => {
    const ctx = createTestDeps();
    ctx.enableAi();
    const bytes = Buffer.from([1, 2, 3, 4]);
    ctx.line.contents.set("img1", { data: bytes, contentType: "image/jpeg" });
    const asked = await handleImage("U1", { messageId: "img1", bytes, contentType: "image/jpeg" }, ctx.deps);
    expect(plain(asked)).not.toContain("เข้าคลังแล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    const saved = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    expect(plain(saved)).toContain("ใบเสร็จ");
    const assets = await ctx.repo.listAssets("U1");
    expect(assets).toHaveLength(1);
    expect(assets[0]?.kind).toBe("image");
    expect(assets[0]?.blobUrl).toBeNull();
    expect(assets[0]?.summary).toContain("ใบเสร็จ");
  });

  it("stores extracted file text when blob and a long summary are unavailable", async () => {
    const ctx = createTestDeps();
    const text = "สัญญาเช่าบ้านฉบับนี้ทำขึ้นเพื่อทดสอบการอ่านไฟล์ข้อความของตุ๋ยดุ้ยให้ครบถ้วน";
    await handleFile("U1", { filename: "lease.txt", bytes: Buffer.from(text), contentType: "text/plain" }, ctx.deps);
    const asset = (await ctx.repo.listAssets("U1"))[0];
    expect(asset?.blobUrl).toBeNull();
    expect(asset?.extractedText).toContain("สัญญาเช่าบ้าน");
    expect(asset?.summary).toContain("สัญญาเช่าบ้าน");
  });

  it("reads docx text and prefers extracted text over a raw pdf", async () => {
    const docx = zipSync({
      "word/document.xml": strToU8("<w:document><w:p><w:t>สัญญาเช่าบ้าน</w:t></w:p></w:document>"),
    });
    const read = await readDocument("contract.docx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(read.kind).toBe("docx");
    expect(read.text).toContain("สัญญาเช่าบ้าน");
    expect(summaryMode("x".repeat(40), true, "gemini")).toBe("text");
    expect(summaryMode("สั้น", true, "gemini")).toBe("pdf");
    expect(summaryMode("สั้น", true, "openai")).toBe("none");
  });
});

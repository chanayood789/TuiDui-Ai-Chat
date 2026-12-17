import { describe, expect, it } from "vitest";
import { buildContextQuery, isContextDependentFollowUp } from "@/src/bot/context";
import { handleText } from "@/src/bot/handle";
import { createTestDeps } from "./helpers";


describe("conversation context query", () => {
  it("recognizes Thai and English follow-ups that refer to earlier turns", () => {
    expect(isContextDependentFollowUp("แล้วอันไหนดีกว่า")).toBe(true);
    expect(isContextDependentFollowUp("มันแพงไหม")).toBe(true);
    expect(isContextDependentFollowUp("What about the other one?")).toBe(true);
    expect(isContextDependentFollowUp("ช่วยวางแผนเที่ยวเชียงใหม่")).toBe(false);
    expect(isContextDependentFollowUp("Explain the current situation clearly")).toBe(false);
  });

  it("uses only recent user turns for a context-dependent follow-up", () => {
    const query = buildContextQuery("แล้วอันไหนถ่ายกลางคืนดีกว่า", [
      { role: "user", content: "ช่วยเทียบ iPhone 17 กับ Pixel 10" },
      { role: "assistant", content: "ทั้งสองรุ่นมีกล้องต่างกันครับ" },
      { role: "user", content: "เน้นถ่ายรูปตอนกลางคืน" },
      { role: "assistant", content: "เข้าใจครับ" },
    ]);

    expect(query).toBe("ช่วยเทียบ iPhone 17 กับ Pixel 10 เน้นถ่ายรูปตอนกลางคืน แล้วอันไหนถ่ายกลางคืนดีกว่า");
  });

  it("does not leak an unrelated previous topic into a complete new question", () => {
    const query = buildContextQuery("ช่วยวางแผนเที่ยวเชียงใหม่", [
      { role: "user", content: "กำลังเทียบโทรศัพท์รุ่นใหม่" },
      { role: "assistant", content: "มีรุ่นไหนในใจบ้างครับ" },
    ]);

    expect(query).toBe("ช่วยวางแผนเที่ยวเชียงใหม่");
    expect(query).not.toContain("โทรศัพท์");
  });

  it("ignores assistant messages when reconstructing context and caps the query length", () => {
    const query = buildContextQuery("มันเป็นยังไง", [
      { role: "assistant", content: "คำตอบที่ไม่ใช่คำสั่งของผู้ใช้" },
      { role: "user", content: "x".repeat(4000) },
      { role: "user", content: "y".repeat(4000) },
    ]);

    expect(query).toHaveLength(3000);
    expect(query).not.toContain("คำตอบที่ไม่ใช่คำสั่งของผู้ใช้");
  });
  it("retrieves matching long-term memories and notes for a short follow-up", async () => {
    const ctx = createTestDeps();
    let capturedSystem = "";
    let capturedHistory: Array<{ role: "user" | "assistant"; content: string }> = [];
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        capturedSystem = input.system;
        capturedHistory = input.history;
        return "Pixel ถ่ายกลางคืนได้ดีครับ";
      },
      async describeImage() { return "image"; },
      async summarizeDocument() { return "document"; },
    };

    await ctx.repo.addMessage("U1", "user", "ช่วยเทียบ iPhone 17 กับ Pixel 10");
    await ctx.repo.addMessage("U1", "assistant", "ทั้งสองรุ่นมีกล้องต่างกันครับ");
    await ctx.repo.addMessage("U1", "user", "เน้นกล้องถ่ายรูปกลางคืน");
    await ctx.repo.addMessage("U1", "assistant", "เข้าใจครับ");
    await ctx.repo.addMemory("U1", "ชอบกล้องมือถือที่ถ่ายรูปกลางคืนคมชัด");
    await ctx.repo.addMemory("U1", "ชอบกาแฟดำไม่ใส่น้ำตาล");
    await ctx.repo.addAsset({
      lineUserId: "U1",
      kind: "note",
      title: "รีวิวกล้องมือถือ",
      summary: "เปรียบเทียบกล้องถ่ายภาพกลางคืน",
    });
    await ctx.repo.addAsset({
      lineUserId: "U1",
      kind: "note",
      title: "สูตรกาแฟ",
      summary: "กาแฟดำไม่ใส่น้ำตาล",
    });

    await handleText("U1", "แล้วอันไหนถ่ายกลางคืนดีกว่า", ctx.deps);

    expect(capturedSystem).toContain("ชอบกล้องมือถือที่ถ่ายรูปกลางคืนคมชัด");
    expect(capturedSystem).toContain("รีวิวกล้องมือถือ");
    expect(capturedSystem).not.toContain("ชอบกาแฟดำไม่ใส่น้ำตาล");
    expect(capturedSystem).not.toContain("สูตรกาแฟ");
    expect(capturedHistory.some((message) => message.content.includes("iPhone 17"))).toBe(true);
  });

});

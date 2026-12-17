import { describe, expect, it } from "vitest";
import { buildContextQuery, isContextDependentFollowUp } from "@/src/bot/context";

describe("conversation context query", () => {
  it("recognizes Thai and English follow-ups that refer to earlier turns", () => {
    expect(isContextDependentFollowUp("แล้วอันไหนดีกว่า")).toBe(true);
    expect(isContextDependentFollowUp("มันแพงไหม")).toBe(true);
    expect(isContextDependentFollowUp("What about the other one?")).toBe(true);
    expect(isContextDependentFollowUp("ช่วยวางแผนเที่ยวเชียงใหม่")).toBe(false);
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
});

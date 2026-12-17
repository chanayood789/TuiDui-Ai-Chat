import { describe, expect, it } from "vitest";
import { stripTrailingEvidenceNote } from "@/src/ai/client";

describe("evidence note formatting", () => {
  it("removes an automatically appended Thai evidence note", () => {
    expect(stripTrailingEvidenceNote(
      "สรุปข่าว AI สองตัวทดลองคุยกัน\n\nหมายเหตุ: มีบางประเด็นที่แหล่งข้อมูลยังยืนยันไม่ได้ จึงควรตรวจสอบเพิ่มเติม",
    )).toBe("สรุปข่าว AI สองตัวทดลองคุยกัน");
  });

  it("keeps the answer unchanged when there is no trailing evidence note", () => {
    expect(stripTrailingEvidenceNote("สรุปข่าวพร้อมแหล่งอ้างอิง")).toBe("สรุปข่าวพร้อมแหล่งอ้างอิง");
  });

  it("does not remove a note-like phrase in the middle of the answer", () => {
    expect(stripTrailingEvidenceNote("หมายเหตุ: ตัวอย่างในเนื้อหา\nรายละเอียดเพิ่มเติม"))
      .toBe("หมายเหตุ: ตัวอย่างในเนื้อหา\nรายละเอียดเพิ่มเติม");
  });
});

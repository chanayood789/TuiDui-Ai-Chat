import { describe, expect, it } from "vitest";
import { messagePlainText, parsePostback, reminderNotice, type ReminderNoticeInput } from "@/src/line/messages";
import type { LineFlexButton, LineFlexMessage, LineFlexText } from "@/src/line/types";
import { bkkDateTime, formatBkk } from "@/src/time/bangkok";

const NOW = bkkDateTime(2026, 4, 8, 10, 0);
const HEX = /^#[0-9A-F]{6}$/;

function card(patch: Partial<ReminderNoticeInput> = {}, now = NOW): LineFlexMessage {
  return reminderNotice(
    {
      id: "rem-1",
      text: "กินข้าว",
      urgent: false,
      ...patch,
    },
    now,
  );
}

function bodyTexts(message: LineFlexMessage): LineFlexText[] {
  return message.contents.body.contents.filter((item): item is LineFlexText => item.type === "text");
}

function buttons(message: LineFlexMessage): LineFlexButton[] {
  const footer = message.contents.footer;
  if (!footer) throw new Error("missing footer");
  return footer.contents.filter((item): item is LineFlexButton => item.type === "button");
}

function assertFlexShape(message: LineFlexMessage): void {
  expect(message.type).toBe("flex");
  expect(message.altText.trim().length).toBeGreaterThan(0);
  expect(message.altText.length).toBeLessThanOrEqual(400);
  expect(message.contents.type).toBe("bubble");
  expect(message.contents.size).toBe("mega");
  expect(message.contents.header?.layout).toBe("vertical");
  expect(message.contents.body.layout).toBe("vertical");
  expect(message.contents.footer).toMatchObject({ type: "box", layout: "vertical", spacing: "sm" });
  expect(buttons(message)).toHaveLength(2);

  const colors: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record.type === "box" && Array.isArray(record.contents) && record.contents.length === 0) {
      throw new Error("Flex box has no contents");
    }
    for (const [key, child] of Object.entries(record)) {
      if ((key === "text" || key === "altText" || key === "label" || key === "displayText" || key === "data") && typeof child === "string") {
        expect(child.trim().length).toBeGreaterThan(0);
      }
      if (typeof child === "string" && /color/i.test(key)) colors.push(child);
      else walk(child);
    }
  };
  walk(message);
  expect(colors.length).toBeGreaterThan(0);
  for (const color of colors) expect(color).toMatch(HEX);
}

describe("LINE flex reminder card", () => {
  it.each([
    {
      name: "urgent flag",
      patch: { urgent: true, text: "กินข้าว" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "ห้ามพลาด",
      patch: { text: "ห้ามพลาดประชุม" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "ด่วนมาก",
      patch: { text: "ด่วนมาก ส่งงาน" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "ด่วนที่สุด",
      patch: { text: "ด่วนที่สุด โทรหาหมอ" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "ต้องไม่พลาด",
      patch: { text: "ต้องไม่พลาดนัด" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "สำคัญมาก",
      patch: { text: "สำคัญมาก ส่งเอกสาร" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "urgent keyword",
      patch: { text: "urgent call" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "critical",
      patch: { text: "critical deploy" },
      banner: "#DC2626",
      accent: "#FEF2F2",
      border: "#FCA5A5",
      label: "🚨 ด่วน ห้ามพลาด",
    },
    {
      name: "สำคัญ",
      patch: { text: "นัดสำคัญ" },
      banner: "#EA580C",
      accent: "#FFF7ED",
      border: "#FDBA74",
      label: "⚡ สำคัญ",
    },
    {
      name: "ปานกลาง",
      patch: { text: "ปานกลาง ซื้อของ" },
      banner: "#EA580C",
      accent: "#FFF7ED",
      border: "#FDBA74",
      label: "⚡ สำคัญ",
    },
    {
      name: "important",
      patch: { text: "important review" },
      banner: "#EA580C",
      accent: "#FFF7ED",
      border: "#FDBA74",
      label: "⚡ สำคัญ",
    },
    {
      name: "medium",
      patch: { text: "medium task" },
      banner: "#EA580C",
      accent: "#FFF7ED",
      border: "#FDBA74",
      label: "⚡ สำคัญ",
    },
    {
      name: "high",
      patch: { text: "high priority" },
      banner: "#EA580C",
      accent: "#FFF7ED",
      border: "#FDBA74",
      label: "⚡ สำคัญ",
    },
    {
      name: "normal",
      patch: { text: "กินข้าว" },
      banner: "#0284C7",
      accent: "#F0F9FF",
      border: "#7DD3FC",
      label: "🔔 แจ้งเตือน",
    },
  ])("paints $name as $banner", ({ patch, banner, accent, border, label }) => {
    const message = card(patch);
    assertFlexShape(message);
    expect(message.contents.header?.backgroundColor).toBe(banner);
    expect(message.contents.header?.contents[0]).toMatchObject({
      type: "text",
      text: label,
      color: "#FFFFFF",
      weight: "bold",
      size: "xl",
      wrap: true,
    });
    expect(message.contents.body.backgroundColor).toBe(accent);
    expect(message.contents.body.borderColor).toBe(border);
    const title = bodyTexts(message)[0];
    expect(title).toMatchObject({
      type: "text",
      text: patch.text,
      size: "xxl",
      weight: "bold",
      color: "#111827",
      wrap: true,
    });
    expect(message.altText).toBe(`${label}: ${patch.text}`);
    expect(messagePlainText(message)).toBe(message.altText);
  });

  it("keeps an urgent flag red even when the task text says สำคัญ", () => {
    const message = card({ urgent: true, text: "นัดสำคัญ" });
    expect(message.contents.header?.backgroundColor).toBe("#DC2626");
    expect(bodyTexts(message)[0]?.text).toBe("นัดสำคัญ");
    expect(message.altText).toBe("🚨 ด่วน ห้ามพลาด: นัดสำคัญ");
  });

  it("does not treat a negated or lookalike word as urgent", () => {
    expect(card({ text: "ไม่ด่วน กินข้าว" }).contents.header?.backgroundColor).toBe("#0284C7");
    expect(card({ text: "ไม่ด่วนที่สุด" }).contents.header?.backgroundColor).toBe("#0284C7");
    expect(card({ text: "ไม่สำคัญ" }).contents.header?.backgroundColor).toBe("#0284C7");
    expect(card({ text: "highlight the notes" }).contents.header?.backgroundColor).toBe("#0284C7");
    expect(card({ text: "urgency plan" }).contents.header?.backgroundColor).toBe("#0284C7");
    expect(bodyTexts(card({ text: "ไม่ด่วน กินข้าว" }))[0]?.text).toBe("ไม่ด่วน กินข้าว");
  });

  it("keeps the done and snooze postbacks compatible with the handler", () => {
    const message = card({ id: "6f0c2c3e-1b2a-4d5e-9f70-abcdef123456", urgent: true, text: "โทรหาแม่" });
    const [done, snooze] = buttons(message);
    expect(done).toMatchObject({
      type: "button",
      style: "primary",
      color: "#16A34A",
      height: "md",
      action: {
        type: "postback",
        label: "เรียบร้อย",
        data: "a=done&id=6f0c2c3e-1b2a-4d5e-9f70-abcdef123456",
        displayText: "เรียบร้อย",
      },
    });
    expect(snooze).toMatchObject({
      type: "button",
      style: "secondary",
      height: "md",
      action: {
        type: "postback",
        label: "เลื่อน 1 ชม.",
        data: "a=snooze&id=6f0c2c3e-1b2a-4d5e-9f70-abcdef123456",
        displayText: "เลื่อน 1 ชม.",
      },
    });
    expect(snooze?.color).toBeUndefined();
    expect(parsePostback(done?.action.type === "postback" ? done.action.data : "")).toEqual({
      action: "done",
      id: "6f0c2c3e-1b2a-4d5e-9f70-abcdef123456",
    });
    expect(parsePostback(snooze?.action.type === "postback" ? snooze.action.data : "")).toEqual({
      action: "snooze",
      id: "6f0c2c3e-1b2a-4d5e-9f70-abcdef123456",
    });
  });

  it("shows a Bangkok day label from nextFireAt and ignores the stored clock", () => {
    const due = bkkDateTime(2026, 4, 8, 3, 20);
    const message = card({ nextFireAt: due, hour: 9, minute: 0 });
    expect(bodyTexts(message)[1]).toMatchObject({
      type: "text",
      text: "⏰ วันนี้ 03:20 น.",
      size: "md",
      color: "#4B5563",
      wrap: true,
    });
  });

  it("labels tomorrow, yesterday, and any other day", () => {
    expect(bodyTexts(card({ nextFireAt: bkkDateTime(2026, 4, 9, 8, 5) }))[1]?.text).toBe("⏰ พรุ่งนี้ 08:05 น.");
    expect(bodyTexts(card({ nextFireAt: bkkDateTime(2026, 4, 7, 23, 50) }))[1]?.text).toBe("⏰ เมื่อวาน 23:50 น.");
    const later = bkkDateTime(2026, 4, 12, 18, 0);
    expect(bodyTexts(card({ nextFireAt: later }))[1]?.text).toBe(`⏰ ${formatBkk(later)}`);
  });

  it("falls back to the stored clock when the due instant is missing", () => {
    const message = card({ nextFireAt: null, hour: 15, minute: 5 });
    expect(bodyTexts(message)[1]?.text).toBe("⏰ 15:05 น.");
    const invalid = card({ nextFireAt: new Date("nope"), hour: 8, minute: 30 });
    expect(bodyTexts(invalid)[1]?.text).toBe("⏰ 08:30 น.");
  });

  it("omits the time line when no due date or clock is available", () => {
    const message = card({ nextFireAt: null });
    assertFlexShape(message);
    expect(bodyTexts(message)).toHaveLength(1);
    expect(JSON.stringify(message)).not.toContain("⏰");
    const badClock = card({ nextFireAt: null, hour: 25, minute: 0 });
    expect(bodyTexts(badClock)).toHaveLength(1);
  });

  it("keeps the user's exact task text, including a leading ด่วน", () => {
    const message = card({ urgent: true, text: "  ด่วน กินข้าว  " });
    expect(bodyTexts(message)[0]?.text).toBe("ด่วน กินข้าว");
    expect(message.contents.header?.backgroundColor).toBe("#DC2626");
  });

  it("replaces an empty title and still sends a non-empty alt text", () => {
    for (const text of ["", "   ", "\n\t", "\u200B\uFEFF"]) {
      const message = card({ text });
      assertFlexShape(message);
      expect(bodyTexts(message)[0]?.text).toBe("มีเรื่องต้องทำครับ");
      expect(message.altText).toBe("🔔 แจ้งเตือน: มีเรื่องต้องทำครับ");
    }
  });

  it("truncates altText on a grapheme boundary", () => {
    const prefix = "🔔 แจ้งเตือน: ";
    const pad = "ก".repeat(400 - prefix.length - 1);
    const title = `${pad}ก่🚨`;
    const message = card({ text: title });
    assertFlexShape(message);
    const rest = message.altText.slice(prefix.length);
    expect(message.altText.length).toBe(prefix.length + pad.length);
    expect(message.altText.length).toBeLessThanOrEqual(400);
    expect(rest).toBe(pad);
    expect(rest.includes("่")).toBe(false);
    expect(message.altText.includes("🚨")).toBe(false);
    const tail = message.altText.charCodeAt(message.altText.length - 1);
    expect(tail >= 0xd800 && tail <= 0xdbff).toBe(false);
    expect(bodyTexts(message)[0]?.text).toBe(title);
  });

  it("caps an enormous task in the bubble and keeps altText within 400", () => {
    const title = `เริ่ม${"ก".repeat(2500)}`;
    const message = card({ urgent: true, text: title });
    assertFlexShape(message);
    const shown = bodyTexts(message)[0]?.text ?? "";
    expect(shown.startsWith("เริ่ม")).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(2000);
    expect(shown.length).toBeGreaterThan(0);
    expect(message.altText.startsWith("🚨 ด่วน ห้ามพลาด: เริ่ม")).toBe(true);
    expect(message.altText.length).toBeLessThanOrEqual(400);
  });
});

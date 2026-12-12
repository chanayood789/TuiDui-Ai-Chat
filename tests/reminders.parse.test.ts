import { describe, expect, it } from "vitest";
import { parseReminder } from "@/src/reminders/parse";
import { bkkDateTime } from "@/src/time/bangkok";
import { NOW } from "./helpers";

function ok(text: string, now = NOW) {
  const result = parseReminder(text, now);
  expect(result.kind).toBe("ok");
  if (result.kind !== "ok") throw new Error("expected a reminder");
  return result.draft;
}

describe("Thai reminder parsing", () => {
  it("reads บ่ายสาม as 15:00 today", () => {
    const draft = ok("เตือนฉันบ่ายสามไปรับลูก");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-08T08:00:00.000Z");
    expect(draft.text).toBe("ไปรับลูก");
    expect(draft.urgent).toBe(false);
    expect(draft.recurrence).toBeNull();
  });

  it("reads 2 ทุ่ม as 20:00", () => {
    const draft = ok("เตือน 2 ทุ่มกินยา");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-08T13:00:00.000Z");
    expect(draft.text).toBe("กินยา");
  });

  it("reads บ่ายสามครึ่ง as 15:30", () => {
    const draft = ok("บ่ายสามครึ่งเตือนรับพัสดุ");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-08T08:30:00.000Z");
    expect(draft.text).toBe("รับพัสดุ");
  });

  it("reads พรุ่งนี้เช้า as 08:00 tomorrow", () => {
    const draft = ok("ช่วยเตือนพรุ่งนี้เช้าไปหาหมอ");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-09T01:00:00.000Z");
    expect(draft.text).toBe("ไปหาหมอ");
  });

  it("reads ศุกร์หน้า as the Friday of next week", () => {
    const draft = ok("เตือนศุกร์หน้าบ่ายสามประชุม");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-17T08:00:00.000Z");
    expect(draft.text).toBe("ประชุม");
  });

  it("reads ศุกร์นี้ as this Friday", () => {
    const draft = ok("เตือนศุกร์นี้บ่ายสามประชุม");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-10T08:00:00.000Z");
  });

  it("reads ทุกวันที่ 25 as a monthly reminder at 09:00", () => {
    const draft = ok("ทุกวันที่ 25 เตือนจ่ายค่าบัตร");
    expect(draft.recurrence).toBe("monthly");
    expect(draft.dayOfMonth).toBe(25);
    expect(draft.hour).toBe(9);
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-25T02:00:00.000Z");
    expect(draft.text).toBe("จ่ายค่าบัตร");
  });

  it("keeps an explicit time on a monthly reminder", () => {
    const draft = ok("ทุกวันที่ 25 บ่ายสองจ่ายค่าไฟ");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-25T07:00:00.000Z");
    expect(draft.text).toBe("จ่ายค่าไฟ");
  });

  it("rolls a daily reminder to tomorrow when today's time has passed", () => {
    const draft = ok("เตือนทุกวัน 9:00 ออกกำลังกาย");
    expect(draft.recurrence).toBe("daily");
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-09T02:00:00.000Z");
    expect(draft.text).toBe("ออกกำลังกาย");
  });

  it("reads ทุกวันจันทร์เช้า as weekly Monday 08:00", () => {
    const draft = ok("เตือนทุกวันจันทร์เช้าประชุมทีม");
    expect(draft.recurrence).toBe("weekly");
    expect(draft.weekday).toBe(1);
    expect(draft.hour).toBe(8);
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-13T01:00:00.000Z");
    expect(draft.text).toBe("ประชุมทีม");
  });

  it("marks ด่วน and ห้ามพลาด as urgent", () => {
    const draft = ok("เตือนด่วนห้ามพลาด 2 ทุ่มโทรหาแม่");
    expect(draft.urgent).toBe(true);
    expect(draft.nextFireAt.toISOString()).toBe("2026-04-08T13:00:00.000Z");
    expect(draft.text).toBe("โทรหาแม่");
  });

  it("understands ตีห้า, มะรืนเย็น, เที่ยง, 4 โมงเย็น and 18:30", () => {
    expect(ok("เตือนตีห้าตื่น").nextFireAt.toISOString()).toBe("2026-04-08T22:00:00.000Z");
    expect(ok("เตือนมะรืนเย็นซื้อของ").nextFireAt.toISOString()).toBe("2026-04-10T11:00:00.000Z");
    expect(ok("เตือนเที่ยงกินข้าว").nextFireAt.toISOString()).toBe("2026-04-08T05:00:00.000Z");
    expect(ok("4 โมงเย็นเตือนรับเสื้อ").nextFireAt.toISOString()).toBe("2026-04-08T09:00:00.000Z");
    expect(ok("เตือนวันนี้ 18:30 ไปวิ่ง").nextFireAt.toISOString()).toBe("2026-04-08T11:30:00.000Z");
    expect(ok("เตือน 1 ทุ่มกินยา").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 19, 0).toISOString());
  });

  it("asks for a time when the phrase has no schedule", () => {
    const result = parseReminder("เตือนฉันกินยา", NOW);
    expect(result).toEqual({ kind: "needs_time", text: "กินยา", urgent: false });
  });

  it("ignores ordinary chat", () => {
    expect(parseReminder("สวัสดี", NOW).kind).toBe("none");
  });
});

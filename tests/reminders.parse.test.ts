import { describe, expect, it } from "vitest";
import { detectIntent } from "@/src/bot/intent";
import { isNonCreateReminderMention, normalizeUtterance, parseReminder } from "@/src/reminders/parse";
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

describe("Kedmanee typos for เตือน", () => {
  const typos = ["เตือย", "เตือบ", "เตือม", "เตีอน", "เตืน", "เตอืน"];

  it("rewrites only misspellings that start with เต", () => {
    for (const typo of typos) {
      expect(normalizeUtterance(`${typo}กินยา`), typo).toBe("เตือนกินยา");
      expect(normalizeUtterance(`ช่วย${typo}ที`), typo).toBe("ช่วยเตือนที");
    }
    // Sara e is stored before its consonant: เตือน is เ ต ื อ น.
    const toned = [
      "\u0E40\u0E15\u0E49\u0E37\u0E2D\u0E19", // เ ต ้ ื อ น
      "\u0E40\u0E15\u0E37\u0E48\u0E2D\u0E19", // เ ต ื ่ อ น
      "\u0E40\u0E15\u0E37\u0E2D\u0E48\u0E19", // เ ต ื อ ่ น
      "\u0E40\u0E15\u0E37\u0E48\u0E2D\u0E22", // เ ต ื ่ อ ย
      "\u0E40\u0E15\u0E37\u0E2D\u0E48\u0E22", // เ ต ื อ ่ ย
      "\u0E40\u0E15\u0E35\u0E48\u0E2D\u0E19", // เ ต ี ่ อ น
      "\u0E40\u0E15\u0E37\u0E19\u0E49", // เ ต ื น ้
    ];
    for (const typo of toned) {
      expect(normalizeUtterance(typo), [...typo].map((ch) => ch.codePointAt(0)?.toString(16)).join(" ")).toBe("เตือน");
    }
    expect(normalizeUtterance(normalizeUtterance("เตือยเตือนกินยา"))).toBe("เตือนเตือนกินยา");
  });

  it("never rewrites เดือน or unrelated words that merely contain เต", () => {
    for (const word of ["เดือน", "เดือนหน้า", "เดือนนี้", "เงินเดือน", "ทุกเดือน", "รายเดือน", "ปิดเตา", "เตรียม", "เต็ม", "เตียง", "เติบโต", "เตะ"]) {
      expect(normalizeUtterance(word), word).toBe(word);
    }
    expect(normalizeUtterance("เดือนนี้เตือยจ่ายเงินเดือน")).toBe("เดือนนี้เตือนจ่ายเงินเดือน");
    expect(parseReminder("เดือนหน้าไปเที่ยว", NOW).kind).toBe("none");
    expect(parseReminder("เงินเดือนออกวันศุกร์", NOW).kind).toBe("none");
    expect(parseReminder("เตือนปิดเตา", NOW)).toEqual({ kind: "needs_time", text: "ปิดเตา", urgent: false });
  });

  it("keeps เดือน inside a real monthly reminder title", () => {
    const draft = ok("เตือนทุกเดือนวันที่ 5 จ่ายเงินเดือน");
    expect(draft.recurrence).toBe("monthly");
    expect(draft.dayOfMonth).toBe(5);
    expect(draft.hour).toBe(9);
    expect(draft.text).toBe("จ่ายเงินเดือน");
    expect(draft.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 5, 5, 9, 0).toISOString());
  });

  it("parses เตือยอาบน้ำตอน 03.41 and drops the dangling ตอน", () => {
    const sameDay = ok("เตือยอาบน้ำตอน 03.41", bkkDateTime(2026, 4, 8, 2, 0));
    expect(sameDay.text).toBe("อาบน้ำ");
    expect(sameDay.hour).toBe(3);
    expect(sameDay.minute).toBe(41);
    expect(sameDay.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 3, 41).toISOString());

    const nextDay = ok("เตือนอาบน้ำตอน 03.41", NOW);
    expect(nextDay.text).toBe("อาบน้ำ");
    expect(nextDay.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 3, 41).toISOString());

    const justBefore = ok("อาบน้ำตอน 03.41 เตือน", bkkDateTime(2026, 4, 8, 3, 40));
    expect(justBefore.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 3, 41).toISOString());

    const alreadyDue = ok("\u0E40\u0E15\u0E37\u0E48\u0E2D\u0E19อาบน้ำตอน 03.41", bkkDateTime(2026, 4, 8, 3, 41));
    expect(alreadyDue.text).toBe("อาบน้ำ");
    expect(alreadyDue.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 3, 41).toISOString());
  });

  it("strips ตอน and เวลา only when they introduce the removed time", () => {
    expect(ok("เตือนอาบน้ำ เวลา 18:30").text).toBe("อาบน้ำ");
    expect(ok("เตือนประชุม เวลา 18:30").text).toBe("ประชุม");
    expect(ok("เตือนดูซีรีส์ตอนจบ 2 ทุ่ม").text).toBe("ดูซีรีส์ตอนจบ");
    expect(ok("เตือนดูซีรีส์ตอนจบตอน 03.41", bkkDateTime(2026, 4, 8, 2, 0)).text).toBe("ดูซีรีส์ตอนจบ");
    expect(ok("เตือนกำหนดเวลานัด 5 โมงเย็น").text).toBe("กำหนดเวลานัด");
    expect(ok("เตือนอาบน้ำตอนนี้ 5 โมงเย็น").text).toBe("อาบน้ำตอนนี้");
    expect(ok("เตือนประชุมตอนเช้า").text).toBe("ประชุม");
    expect(parseReminder("เตือนกำหนดเวลา", NOW)).toEqual({ kind: "needs_time", text: "กำหนดเวลา", urgent: false });
  });
});

describe("complaints and how-to questions are not new reminders", () => {
  const complaints = [
    "ไม่เห็นเตือน",
    "ไม่ได้เตือน",
    "ยังไม่เตือน",
    "ทำไมไม่เตือน",
    "ไม่เตือน",
    "ไม่เตือนเลย",
    "ไม่เด้งเตือน",
    "เตือนไม่เด้ง",
    "เตือนไม่ขึ้น",
    "เตือนไม่มา",
    "ลืมเตือน",
    "ไม่ได้ตั้งเตือน",
    "ไม่เห็นแจ้งเตือน",
    "ไม่ได้รับการแจ้งเตือน",
    "ไม่ต้องเตือนแล้ว",
    "ตั้งเตือนยังไง",
    "เตือนยังไง",
    "วิธีตั้งเตือน",
    "เตือนความจำคืออะไร",
    "ไม่เห็นเตือย",
    "ทำไมยังไม่เตือน",
    "ฉันลืมเตือนแม่ 5 โมงเย็น",
    "ไม่เห็นเตือนตอน 03.41",
    "เตือนไม่มาค่ะ",
    "เตือนไม่มาเลย",
  ];

  it("returns none for negations, missed alerts, and meta questions", () => {
    for (const text of complaints) {
      expect(isNonCreateReminderMention(text), text).toBe(true);
      expect(parseReminder(text, NOW).kind, text).toBe("none");
      expect(detectIntent(text, NOW).type, text).toBe("chat");
    }
  });

  it("still creates reminders that only look a little negative", () => {
    const mom = ok("อย่าลืมเตือนแม่ 5 โมงเย็น");
    expect(mom.text).toBe("แม่");
    expect(mom.hour).toBe(17);
    expect(mom.minute).toBe(0);
    expect(mom.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 17, 0).toISOString());

    const medicine = ok("เตือนไม่ให้ลืมกินยา 2 ทุ่ม");
    expect(medicine.text).toBe("ไม่ให้ลืมกินยา");
    expect(medicine.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 20, 0).toISOString());

    const homework = ok("ช่วยเตือนไม่ให้ลืมส่งงาน พรุ่งนี้");
    expect(homework.text).toBe("ไม่ให้ลืมส่งงาน");
    expect(homework.hour).toBe(9);
    expect(homework.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 9, 0).toISOString());

    expect(ok("เตือนยังไม่กินยา 2 ทุ่ม").text).toBe("ยังไม่กินยา");
    expect(ok("เตือนไม่ต้องลืมกุญแจ 8 โมงเช้า").text).toBe("ไม่ต้องลืมกุญแจ");
    expect(ok("เตือนไม่มาสาย 8 โมงเช้า").text).toBe("ไม่มาสาย");
    expect(ok("อย่าลืมไปหาหมอพรุ่งนี้").text).toBe("ไปหาหมอ");
    expect(isNonCreateReminderMention("ห้ามลืมเตือนแม่ 8 โมงเช้า")).toBe(false);
    expect(ok("ห้ามลืมเตือนแม่ 8 โมงเช้า").text).toContain("แม่");

    for (const text of [
      "อย่าลืมเตือนแม่ 5 โมงเย็น",
      "เตือนไม่ให้ลืมกินยา 2 ทุ่ม",
      "ช่วยเตือนไม่ให้ลืมส่งงาน พรุ่งนี้",
      "อย่า ลืมเตือนแม่ 5 โมงเย็น",
    ]) {
      expect(isNonCreateReminderMention(text), text).toBe(false);
      expect(parseReminder(text, NOW).kind, text).toBe("ok");
    }
  });

  it("leaves list, cancel, and edit commands to the intent router", () => {
    expect(detectIntent("มีเตือนอะไรบ้าง", NOW).type).toBe("reminder_list");
    expect(detectIntent("มีเตือยอะไรบ้าง", NOW).type).toBe("reminder_list");
    expect(detectIntent("ยกเลิกเตือนอาบน้ำ", NOW)).toEqual({ type: "reminder_cancel", query: "อาบน้ำ" });
    expect(detectIntent("ยกเลิกเตือยอาบน้ำ", NOW)).toEqual({ type: "reminder_cancel", query: "อาบน้ำ" });
    expect(detectIntent("เลื่อนเตือนอาบน้ำเป็น 4 โมงเย็น", NOW)).toMatchObject({
      type: "reminder_edit",
      query: "อาบน้ำ",
    });
    expect(detectIntent("เลื่อนเตือยอาบน้ำเป็น 4 โมงเย็น", NOW)).toMatchObject({
      type: "reminder_edit",
      query: "อาบน้ำ",
    });
    expect(parseReminder("เลื่อนเตือนอีก 2 ชั่วโมง", NOW).kind).toBe("none");
    expect(detectIntent("เลื่อนเตือนอีก 2 ชั่วโมง", NOW).type).toBe("chat");
    expect(detectIntent("ตั้งเตือน", NOW).type).toBe("menu_reminder");
  });
});

describe("relative Thai durations", () => {
  it("schedules อีก N นาที / ชั่วโมง / ชม. from now and removes the span", () => {
    const twoMinutes = ok("เตือนด่วน อีก 2 นาที ทดสอบการ์ดใหม่");
    expect(twoMinutes.urgent).toBe(true);
    expect(twoMinutes.text).toBe("ทดสอบการ์ดใหม่");
    expect(twoMinutes.recurrence).toBeNull();
    expect(twoMinutes.hour).toBe(10);
    expect(twoMinutes.minute).toBe(2);
    expect(twoMinutes.nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());

    const stove = ok("เตือนอีก 10 นาทีปิดเตา");
    expect(stove.text).toBe("ปิดเตา");
    expect(stove.urgent).toBe(false);
    expect(stove.nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString());

    expect(ok("เตือนอีก10นาทีปิดเตา").text).toBe("ปิดเตา");
    expect(ok("เตือนในอีก 10 นาทีปิดเตา").text).toBe("ปิดเตา");
    expect(ok("อีก 2 นาทีเตือนปิดเตา").text).toBe("ปิดเตา");
    expect(ok("เตือนอีกสองนาทีดื่มน้ำ").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());
    expect(ok("เตือนอีก ๒ นาทีดื่มน้ำ").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());
    expect(ok("เตือนอีกสิบห้านาทียืดเส้น").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 15 * 60_000).toISOString());

    const oneHour = ok("เตือนอีก 1 ชั่วโมงโทรกลับ");
    expect(oneHour.text).toBe("โทรกลับ");
    expect(oneHour.hour).toBe(11);
    expect(oneHour.minute).toBe(0);
    expect(oneHour.nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 60 * 60_000).toISOString());

    const twoHours = ok("เตือนอีก 2 ชม.ปิดเตา");
    expect(twoHours.text).toBe("ปิดเตา");
    expect(twoHours.hour).toBe(12);
    expect(twoHours.minute).toBe(0);
    expect(ok("เตือนอีก 2 ชมปิดเตา").text).toBe("ปิดเตา");
    expect(ok("เตือนอีก 2 ชั่วโมงปิดเตา").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 2 * 60 * 60_000).toISOString());

    expect(ok("เตือนอีกครึ่งชั่วโมงออกจากบ้าน").text).toBe("ออกจากบ้าน");
    expect(ok("เตือนอีกครึ่งชั่วโมงออกจากบ้าน").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    expect(ok("เตือนอีกครึ่งชม.พักสายตา").nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    expect(ok("เตือนอีกครึ่งชมพักสายตา").text).toBe("พักสายตา");
    expect(ok("เตือนอีก 1 ชั่วโมงครึ่งพัก").text).toBe("พัก");
    expect(ok("เตือนอีก 1 ชั่วโมงครึ่งพัก").minute).toBe(30);
    expect(ok("เตือนอีกหนึ่งชั่วโมงนัดหมาย").hour).toBe(11);
  });

  it("rolls a relative duration across midnight in Bangkok", () => {
    const now = bkkDateTime(2026, 4, 8, 23, 50);
    const draft = ok("เตือนอีก 20 นาทีเช็คประตู", now);
    expect(draft.text).toBe("เช็คประตู");
    expect(draft.hour).toBe(0);
    expect(draft.minute).toBe(10);
    expect(draft.nextFireAt.toISOString()).toBe(new Date(now.getTime() + 20 * 60_000).toISOString());
    expect(draft.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 0, 10).toISOString());
  });

  it("keeps an explicit clock or recurrence when both are present", () => {
    const clock = ok("เตือนอีก 10 นาทีตอน 5 โมงเย็นปิดเตา");
    expect(clock.text).toBe("อีก 10 นาทีปิดเตา");
    expect(clock.hour).toBe(17);
    expect(clock.minute).toBe(0);
    expect(clock.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 17, 0).toISOString());

    const daily = ok("เตือนทุกวันอีก 2 นาทีกินยา");
    expect(daily.recurrence).toBe("daily");
    expect(daily.hour).toBe(9);
    expect(daily.text).toContain("กินยา");
    expect(daily.nextFireAt.toISOString()).not.toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());
  });

  it("treats วันนี้ as compatible with a relative offset", () => {
    const draft = ok("เตือนอีก 2 นาทีวันนี้ปิดเตา");
    expect(draft.text).toBe("ปิดเตา");
    expect(draft.nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 2 * 60_000).toISOString());
  });

  it("asks for a time when อีก has no countable unit", () => {
    expect(parseReminder("เตือนอีกหน่อย", NOW)).toEqual({ kind: "needs_time", text: "อีกหน่อย", urgent: false });
    expect(parseReminder("เตือนอีก 0 นาทีกินยา", NOW).kind).toBe("needs_time");
  });
});

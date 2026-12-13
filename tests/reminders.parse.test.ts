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

describe("first person after เตือน", () => {
  it("drops ผม from อีก 1 นาทีเตือนผมลุกขึ้นแปรงฟัน", () => {
    const draft = ok("อีก 1 นาทีเตือนผมลุกขึ้นแปรงฟัน");
    expect(draft.text).toBe("ลุกขึ้นแปรงฟัน");
    expect(draft.hour).toBe(10);
    expect(draft.minute).toBe(1);
    expect(draft.recurrence).toBeNull();
    expect(draft.nextFireAt.toISOString()).toBe(new Date(NOW.getTime() + 60_000).toISOString());

    expect(ok("อีก1นาทีเตือนผมลุกขึ้นแปรงฟัน").text).toBe("ลุกขึ้นแปรงฟัน");
    expect(ok("อีก ๑ นาทีเตือนผมลุกขึ้นแปรงฟัน").text).toBe("ลุกขึ้นแปรงฟัน");
    expect(ok("เตือน ผม ลุกขึ้นแปรงฟัน 11:46").text).toBe("ลุกขึ้นแปรงฟัน");

    const intent = detectIntent("อีก 1 นาทีเตือนผมลุกขึ้นแปรงฟัน", NOW);
    expect(intent).toMatchObject({ type: "reminder_create", draft: { text: "ลุกขึ้นแปรงฟัน" } });
  });

  it("strips a first-person pronoun and the connectors glued to it", () => {
    const cases = [
      ["เตือนผมลุกขึ้นแปรงฟัน 11:46", "ลุกขึ้นแปรงฟัน", 11, 46],
      ["อย่าลืมเตือนผมลุกขึ้นแปรงฟัน 11:46", "ลุกขึ้นแปรงฟัน", 11, 46],
      ["ช่วยเตือนผมด้วยว่าไปหาหมอ 9 โมง", "ไปหาหมอ", 9, 0],
      ["ช่วยเตือนผมด้วย ไปหาหมอ 9 โมง", "ไปหาหมอ", 9, 0],
      ["เตือนผมด้วยนะ กินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["เตือนผมหน่อย กินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["ช่วยเตือนผมให้กินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["เตือนผมให้กินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["เตือนฉันให้กินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["เตือนให้ผมส่งงานพรุ่งนี้ 9 โมง", "ส่งงาน", 9, 0],
      ["เตือนว่าผมไปหาหมอ 9 โมง", "ไปหาหมอ", 9, 0],
      ["เตือนผมว่าไปหาหมอ 9 โมง", "ไปหาหมอ", 9, 0],
      ["เตือนหนูกินข้าว 12:00", "กินข้าว", 12, 0],
      ["เตือนหนู กินข้าว 12:00", "กินข้าว", 12, 0],
      ["เตือนหนูนอน 4 ทุ่ม", "นอน", 22, 0],
      ["เตือนหนูนัดหมอ 9 โมง", "นัดหมอ", 9, 0],
      ["เตือนหนูทดลองสูตร 9 โมง", "ทดลองสูตร", 9, 0],
      ["เตือนกูเกิด 9 โมง", "เกิด", 9, 0],
      ["ช่วยเตือนผมด้วย ว่าไปหาหมอ 9 โมง", "ไปหาหมอ", 9, 0],
      ["ช่วยฝากเตือนผมกินยา 9 โมง", "กินยา", 9, 0],
      ["เตือนดิฉันประชุม 14:00", "ประชุม", 14, 0],
      ["เตือนเค้าไปรับของ 5 โมงเย็น", "ไปรับของ", 17, 0],
      ["เตือนเค้าเรื่องไปหาหมอ 9 โมง", "เรื่องไปหาหมอ", 9, 0],
      ["เตือนกระผมออกกำลัง 6 โมง", "ออกกำลัง", 6, 0],
      ["เตือนกูเก็บของ 9 โมง", "เก็บของ", 9, 0],
      ["เตือนกูตื่นตีห้า", "ตื่น", 5, 0],
      ["เตือนเราไปวิ่ง 18:30", "ไปวิ่ง", 18, 30],
      ["ฝากเตือนผมส่งงาน 9 โมง", "ส่งงาน", 9, 0],
      ["แจ้งเตือนผมประชุม 14:00", "ประชุม", 14, 0],
      ["ตั้งเตือนผมกินยา 2 ทุ่ม", "กินยา", 20, 0],
      ["ช่วย เตือนผมลุกขึ้นแปรงฟัน 11:46", "ลุกขึ้นแปรงฟัน", 11, 46],
      ["อย่าให้ลืมกินยา 9 โมง", "กินยา", 9, 0],
    ] as const;

    for (const [text, title, hour, minute] of cases) {
      const draft = ok(text);
      expect(draft.text, text).toBe(title);
      expect(draft.hour, text).toBe(hour);
      expect(draft.minute, text).toBe(minute);
    }

    expect(ok("ช่วยเตือนผมด้วยว่าไปหาหมอ 9 โมง").nextFireAt.toISOString()).toBe(
      bkkDateTime(2026, 4, 9, 9, 0).toISOString(),
    );
    expect(ok("เตือนให้ผมส่งงานพรุ่งนี้ 9 โมง").nextFireAt.toISOString()).toBe(
      bkkDateTime(2026, 4, 9, 9, 0).toISOString(),
    );
    expect(ok("เตือนหนูกินข้าว 12:00").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 12, 0).toISOString());
  });

  it("asks for a time without leaving the pronoun in the task", () => {
    expect(parseReminder("เตือนผมกินยา", NOW)).toEqual({ kind: "needs_time", text: "กินยา", urgent: false });
    expect(parseReminder("ช่วยเตือนผมด้วยว่าไปหาหมอ", NOW)).toEqual({
      kind: "needs_time",
      text: "ไปหาหมอ",
      urgent: false,
    });
    expect(parseReminder("เตือนผม 9 โมง", NOW)).toMatchObject({
      kind: "ok",
      draft: { text: "เตือนความจำ", hour: 9, minute: 0 },
    });
    expect(parseReminder("เตือนผม", NOW)).toEqual({ kind: "needs_time", text: "เตือนความจำ", urgent: false });
  });

  it("keeps ผม when a hair verb sits between it and เตือน", () => {
    const cases = [
      ["เตือนตัดผม 5 โมงเย็น", "ตัดผม", 17, 0],
      ["เตือน ตัดผม 5 โมงเย็น", "ตัดผม", 17, 0],
      ["เตือนสระผม 2 ทุ่ม", "สระผม", 20, 0],
      ["เตือนย้อมผมพรุ่งนี้ 10 โมง", "ย้อมผม", 10, 0],
      ["เตือนย้อมผม 10 โมง", "ย้อมผม", 10, 0],
      ["เตือนเป่าผม 9 โมง", "เป่าผม", 9, 0],
      ["เตือนทำผม 9 โมง", "ทำผม", 9, 0],
      ["เตือนหวีผม 8 โมงเช้า", "หวีผม", 8, 0],
      ["เตือนโกนผม ตีห้า", "โกนผม", 5, 0],
      ["เตือนไปตัดผม 5 โมงเย็น", "ไปตัดผม", 17, 0],
    ] as const;

    for (const [text, title, hour, minute] of cases) {
      const draft = ok(text);
      expect(draft.text, text).toBe(title);
      expect(draft.hour, text).toBe(hour);
      expect(draft.minute, text).toBe(minute);
    }

    expect(ok("เตือนย้อมผมพรุ่งนี้ 10 โมง").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 10, 0).toISOString());
    expect(ok("เตือนตัดผม 5 โมงเย็น").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 8, 17, 0).toISOString());
    expect(parseReminder("เตือนตัดผม", NOW)).toEqual({ kind: "needs_time", text: "ตัดผม", urgent: false });
  });

  it("does not strip family nouns, เขา, or กัน", () => {
    const cases = [
      ["อย่าลืมเตือนแม่ 5 โมงเย็น", "แม่", 17, 0],
      ["เตือนแม่ให้ซื้อของพรุ่งนี้", "แม่ให้ซื้อของ", 9, 0],
      ["เตือนให้แม่ซื้อของพรุ่งนี้", "ให้แม่ซื้อของ", 9, 0],
      ["ห้ามลืมเตือนแม่ 8 โมงเช้า", "ห้ามลืมแม่", 8, 0],
      ["เตือนพ่อไปรับ 5 โมงเย็น", "พ่อไปรับ", 17, 0],
      ["เตือนพี่โทรกลับ 2 ทุ่ม", "พี่โทรกลับ", 20, 0],
      ["เตือนน้องทำการบ้าน 2 ทุ่ม", "น้องทำการบ้าน", 20, 0],
      ["เตือนเพื่อนรับของ 5 โมงเย็น", "เพื่อนรับของ", 17, 0],
      ["เตือนแฟนโทรกลับ 2 ทุ่ม", "แฟนโทรกลับ", 20, 0],
      ["เตือนเขาไปรับของ 5 โมงเย็น", "เขาไปรับของ", 17, 0],
      ["เตือนกันแดด 2 ทุ่ม", "กันแดด", 20, 0],
      ["เตือนกันลืมกุญแจ 8 โมงเช้า", "กันลืมกุญแจ", 8, 0],
      ["เตือนกันไปตลาด 9 โมง", "กันไปตลาด", 9, 0],
      ["เตือนให้กำลังใจฉัน 9 โมง", "ให้กำลังใจฉัน", 9, 0],
    ] as const;

    for (const [text, title, hour, minute] of cases) {
      const draft = ok(text);
      expect(draft.text, text).toBe(title);
      expect(draft.hour, text).toBe(hour);
      expect(draft.minute, text).toBe(minute);
    }

    expect(ok("เตือนแม่ให้ซื้อของพรุ่งนี้").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 9, 0).toISOString());
  });

  it("keeps compounds that only start with a pronoun or connector syllable", () => {
    const cases = [
      ["เตือนหนูแฮมสเตอร์ 9 โมง", "หนูแฮมสเตอร์", 9, 0],
      ["เตือนหนูตะเภา 9 โมง", "หนูตะเภา", 9, 0],
      ["เตือนหนูน้อยกินยา 8 โมงเช้า", "หนูน้อยกินยา", 8, 0],
      ["เตือนหนูนา 2 ทุ่ม", "หนูนา", 20, 0],
      ["เตือนหนูขาว 9 โมง", "หนูขาว", 9, 0],
      ["เตือนหนูผี 9 โมง", "หนูผี", 9, 0],
      ["เตือนหนูบ้าน 9 โมง", "หนูบ้าน", 9, 0],
      ["เตือนหนูพุก 9 โมง", "หนูพุก", 9, 0],
      ["เตือนเค้าโครงร่าง 9 โมง", "เค้าโครงร่าง", 9, 0],
      ["เตือนเค้ามูลเรื่อง 9 โมง", "เค้ามูลเรื่อง", 9, 0],
      ["เตือนกูเกิลปฏิทิน 9 โมง", "กูเกิลปฏิทิน", 9, 0],
      ["เตือนกูเกิ้ลปฏิทิน 10 โมง", "กูเกิ้ลปฏิทิน", 10, 0],
      ["เตือนผมว่าง 5 โมงเย็น", "ว่าง", 17, 0],
      ["เตือนผมว่ายน้ำ 5 โมงเย็น", "ว่ายน้ำ", 17, 0],
      ["เตือนผมว่าว 4 โมงเย็น", "ว่าว", 16, 0],
      ["เตือนผมด้วยกันไปตลาด 9 โมง", "ด้วยกันไปตลาด", 9, 0],
      ["เตือนผมให้อาหารแมว 7 โมง", "ให้อาหารแมว", 7, 0],
      ["เตือนผมให้เลือด 9 โมง", "ให้เลือด", 9, 0],
      ["เตือนผมให้เงินแม่ 9 โมง", "ให้เงินแม่", 9, 0],
      ["เตือนผมให้เช่าบ้าน 9 โมง", "ให้เช่าบ้าน", 9, 0],
      ["เตือนผมให้เช็คเมล 9 โมง", "เช็คเมล", 9, 0],
      ["เตือนผมให้ยืมเงิน 9 โมง", "ให้ยืมเงิน", 9, 0],
      ["เตือนผมให้ยิ้ม 9 โมง", "ยิ้ม", 9, 0],
      ["เตือนผมให้ยาแมว 9 โมง", "ให้ยาแมว", 9, 0],
      ["เตือนผมให้กำลังใจน้อง 9 โมง", "ให้กำลังใจน้อง", 9, 0],
      ["เตือนผมให้นมลูก 9 โมง", "ให้นมลูก", 9, 0],
      ["เตือนผมให้ของขวัญ 9 โมง", "ให้ของขวัญ", 9, 0],
      ["เตือนให้ทานยา 9 โมง", "ให้ทานยา", 9, 0],
      ["เตือนให้อาหารแมว 7 โมง", "ให้อาหารแมว", 7, 0],
    ] as const;

    for (const [text, title, hour, minute] of cases) {
      const draft = ok(text);
      expect(draft.text, text).toBe(title);
      expect(draft.hour, text).toBe(hour);
      expect(draft.minute, text).toBe(minute);
    }
  });

  it("reads bare N โมง as that clock hour and still prefers qualified forms", () => {
    expect(ok("เตือนประชุม 9 โมง").text).toBe("ประชุม");
    expect(ok("เตือนประชุม 9 โมง").hour).toBe(9);
    expect(ok("เตือนประชุม 9 โมง").minute).toBe(0);
    expect(ok("เตือนประชุม 9 โมง").nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 9, 0).toISOString());

    expect(ok("เตือนประชุม 9 โมงครึ่ง").text).toBe("ประชุม");
    expect(ok("เตือนประชุม 9 โมงครึ่ง").hour).toBe(9);
    expect(ok("เตือนประชุม 9 โมงครึ่ง").minute).toBe(30);

    expect(ok("เตือนประชุมตอน 9 โมง").text).toBe("ประชุม");
    expect(ok("เตือนเก้าโมงกินยา").text).toBe("กินยา");
    expect(ok("เตือนเก้าโมงกินยา").hour).toBe(9);
    expect(ok("เตือนประชุม ๙ โมง").hour).toBe(9);

    const qualified = [
      ["เตือนประชุม 8 โมงเช้า", "ประชุม", 8, 0],
      ["เตือนประชุม 4 โมงเย็น", "ประชุม", 16, 0],
      ["เตือนประชุม 5 โมงเย็น", "ประชุม", 17, 0],
      ["เตือนประชุมบ่าย 3 โมง", "ประชุม", 15, 0],
      ["เตือนประชุมเช้า 9 โมง", "ประชุม", 9, 0],
      ["เตือนอีก 1 ชั่วโมงโทรกลับ", "โทรกลับ", 11, 0],
    ] as const;
    for (const [text, title, hour, minute] of qualified) {
      const draft = ok(text);
      expect(draft.text, text).toBe(title);
      expect(draft.hour, text).toBe(hour);
      expect(draft.minute, text).toBe(minute);
    }

    expect(ok("เตือนอีก 1 ชั่วโมงโทรกลับ").nextFireAt.toISOString()).toBe(
      new Date(NOW.getTime() + 60 * 60_000).toISOString(),
    );

    const clockWins = ok("เตือนอีก 10 นาทีตอน 9 โมงปิดเตา");
    expect(clockWins.text).toBe("อีก 10 นาทีปิดเตา");
    expect(clockWins.hour).toBe(9);
    expect(clockWins.minute).toBe(0);
    expect(clockWins.nextFireAt.toISOString()).toBe(bkkDateTime(2026, 4, 9, 9, 0).toISOString());
  });
});

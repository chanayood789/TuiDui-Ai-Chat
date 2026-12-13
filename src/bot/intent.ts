import { wantsLiveInfo } from "@/src/ai/routing";
import { detectToneCommand } from "@/src/bot/tone-mode";
import type { TalkTone } from "@/src/db/types";
import type { ReminderDraft } from "@/src/reminders/parse";
import { isUrgentText, normalizeUtterance, parseClockTime, parseReminder } from "@/src/reminders/parse";

export type Intent =
  | { type: "greet" }
  | { type: "thanks" }
  | { type: "help" }
  | { type: "wipe_request" }
  | { type: "morning_set"; time: string }
  | { type: "morning_on" }
  | { type: "morning_off" }
  | { type: "reminder_list" }
  | { type: "reminder_cancel_all" }
  | { type: "reminder_cancel"; query: string }
  | { type: "reminder_edit"; query: string; rest: string }
  | { type: "reminder_ack_done" }
  | { type: "reminder_ack_snooze" }
  | { type: "reminder_create"; draft: ReminderDraft }
  | { type: "reminder_needs_time"; text: string; urgent: boolean }
  | { type: "memory_save"; content: string }
  | { type: "memory_list" }
  | { type: "memory_search"; query: string }
  | { type: "memory_delete"; query: string }
  | { type: "note_save"; content: string }
  | { type: "note_list" }
  | { type: "note_search"; query: string }
  | { type: "note_delete"; query: string }
  | { type: "asset_search"; query: string; kind: "image" | "file" }
  | { type: "search_all"; query: string }
  | { type: "menu_reminder" }
  | { type: "menu_search" }
  | { type: "menu_pro" }
  | { type: "app_today" }
  | { type: "app_vault" }
  | { type: "app_settings" }
  | { type: "datetime" }
  | { type: "tone_set"; tone: TalkTone }
  | { type: "chat" };

const DATE_ASK =
  "(?:(?:วันนี้|ตอนนี้|ขณะนี้)\\s*)?(?:วันที่\\s*(?:เท่าไหร่|เท่าไร|อะไร|ไหน)|วัน\\s*อะไร|วัน\\s*ไหน)";
const TIME_ASK =
  "(?:(?:วันนี้|ตอนนี้|ขณะนี้|ปัจจุบัน)\\s*)?(?:กี่โมงแล้ว|กี่โมง|เวลากี่โมงแล้ว|เวลากี่โมง|เวลา\\s*(?:ตอนนี้|อะไร|เท่าไหร่|เท่าไร))";
const DATE_TIME_ASK = new RegExp(
  `^(?:${DATE_ASK})(?:\\s*(?:แล้ว|และ|กับ)?\\s*${TIME_ASK})?$|^(?:${TIME_ASK})(?:\\s*(?:แล้ว|และ|กับ)?\\s*${DATE_ASK})?$`,
);

/** Pure "what date/time is it now" questions. Reminders and topical questions must not match. */
export function isCurrentDateTimeAsk(raw: string): boolean {
  const text = raw
    .replace(/[?？!！.。~～]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:ตุ๋ยดุ้ย\s*)?(?:ช่วย|รบกวน|ขอ)?\s*(?:บอก|ตอบ|ถาม)?\s*(?:หน่อย|ที|ด้วย)?\s*/u, "")
    .replace(/(?:\s*(?:หรือยัง|หรือเปล่า|ได้ไหม|ได้มั้ย|ไหม))?$/u, "")
    .replace(/(?:\s*(?:นะคะ|นะครับ|ค่ะ|คะ|ครับ|จ้า|จ้ะ|นะ|หน่อย|ด้วย|ที))+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 48) return false;
  return DATE_TIME_ASK.test(text);
}

function parseEdit(text: string): { query: string; rest: string } | null {
  const match = /^(?:ช่วย)?(?:เลื่อน|แก้|แก้ไข|เปลี่ยน)(?:การเตือน|เตือนความจำ|เตือน|นัด)\s*(.+)$/.exec(text);
  if (!match?.[1]) return null;
  const body = match[1];
  const index = body.lastIndexOf("เป็น");
  if (index <= 0) return null;
  const query = body.slice(0, index).trim();
  const rest = body.slice(index + "เป็น".length).trim();
  if (!query || !rest) return null;
  return { query, rest };
}

function parseCancel(text: string): { all: boolean; query: string } | null {
  const match = /^(?:ช่วย)?(?:ยกเลิก|ลบ|เลิก)(?:การเตือน|เตือนความจำ|เตือน|นัด)\s*(.*)$/.exec(text);
  if (!match) return null;
  const query = (match[1] ?? "").trim();
  if (!query || /^(ทั้งหมด|ทุกอัน|ทุกตัว|ทั้งหมดเลย)$/.test(query)) return { all: true, query: "" };
  return { all: false, query };
}

export function detectIntent(raw: string, now: Date): Intent {
  const text = normalizeUtterance(raw);
  if (!text) return { type: "chat" };

  if (/ลบข้อมูลทั้งหมด|ล้างข้อมูลทั้งหมด|ลบทุกอย่าง|ล้างทุกอย่าง|รีเซ็ตข้อมูล|ลบข้อมูลของฉันทั้งหมด/.test(text)) {
    return { type: "wipe_request" };
  }
  const tone = detectToneCommand(text);
  if (tone) return { type: "tone_set", tone };
  if (/^(?:สวัสดี|หวัดดี|ดีค่ะ|ดีครับ|hello|hi)(?:ค่ะ|คะ|ครับ|นะ|ตุ๋ยดุ้ย)?$/i.test(text)) return { type: "greet" };
  if (/^(?:ขอบคุณ|ขอบคุณค่ะ|ขอบคุณครับ|thank you|thanks)(?:ค่ะ|คะ|ครับ|นะ|มาก)?$/i.test(text)) return { type: "thanks" };
  if (/^(?:ช่วยอะไรได้บ้าง|ทำอะไรได้บ้าง|ทำอะไรได้|วิธีใช้|เมนู|\/help|help)$/i.test(text)) return { type: "help" };
  if (text === "ตั้งเตือน") return { type: "menu_reminder" };
  if (text === "ค้นหา") return { type: "menu_search" };
  if (/^\/(?:pro|deep|hydrogen)$/i.test(text) || /^คิดลึก\s*[:：]?$/.test(text)) return { type: "menu_pro" };
  if (/^(?:เปิดหน้าวันนี้|หน้าวันนี้|เปิดแดชบอร์ด|แดชบอร์ด|ดูวันนี้|สรุปวันนี้)$/.test(text)) return { type: "app_today" };
  if (/^(?:เปิดคลังโน้ต|เปิดคลัง|คลังโน้ต|คลังไฟล์)$/.test(text)) return { type: "app_vault" };
  if (/^(?:ตั้งค่า|เปิดตั้งค่า)$/.test(text)) return { type: "app_settings" };

  if (/ปิดสรุปเช้า|ปิดสรุปรายวัน/.test(text)) return { type: "morning_off" };
  if (/เปิดสรุปเช้า|เปิดสรุปรายวัน/.test(text)) return { type: "morning_on" };
  if (/สรุปเช้า|สรุปรายวัน/.test(text)) {
    const time = parseClockTime(text);
    if (time) return { type: "morning_set", time };
  }

  if (/^(?:เรียบร้อย|เสร็จแล้ว|เสร็จละ)(?:ค่ะ|คะ|ครับ|นะ|นะคะ)?$/.test(text)) return { type: "reminder_ack_done" };
  if (/^(?:เลื่อนไปอีก|เลื่อนอีก|เลื่อน)\s*(?:1|หนึ่ง)?\s*(?:ชั่วโมง|ชม\.?)$/.test(text) || /^snooze$/i.test(text)) {
    return { type: "reminder_ack_snooze" };
  }

  const edit = parseEdit(text);
  if (edit) return { type: "reminder_edit", query: edit.query, rest: edit.rest };

  const cancel = parseCancel(text);
  if (cancel?.all) return { type: "reminder_cancel_all" };
  if (cancel) return { type: "reminder_cancel", query: cancel.query };

  if (
    !/เตือนฉัน|ตั้งเตือน|ช่วยเตือน|อย่าลืม|อย่าให้ลืม/.test(text) &&
    /รายการเตือน|เตือนอะไร|มีเตือน|ขอดูเตือน|ดูเตือน|นัดอะไรบ้าง|มีนัดอะไร|รายการนัด|อะไรต้องทำ/.test(text)
  ) {
    return { type: "reminder_list" };
  }

  const memoryDelete = /^(?:ช่วย)?(?:ลบความจำ|ลืมเรื่อง|ลบเรื่องที่จำ)\s*(.*)$/.exec(text);
  if (memoryDelete) return { type: "memory_delete", query: (memoryDelete[1] ?? "").trim() };
  if (/ความจำของฉัน|จำอะไรไว้|รายการความจำ|มีความจำอะไร|ความจำทั้งหมด/.test(text)) return { type: "memory_list" };
  const memorySearch = /^(?:ช่วย)?(?:จำได้หรือเปล่าว่า|จำได้ไหมว่า|จำได้มั้ยว่า|จำได้ไหม|จำได้มั้ย|ค้นความจำ|หาความจำ|ความจำเรื่อง|ฉันเคยบอกไว้ว่า|ฉันเคยบอกว่า)\s*(.*)$/.exec(text);
  if (memorySearch) {
    const query = (memorySearch[1] ?? "").trim();
    return query ? { type: "memory_search", query } : { type: "memory_list" };
  }
  const memorySave = /^(?:ช่วย)?(?:จำไว้หน่อย|จำไว้|จำหน่อย|ช่วยจำ)(?:ว่า|ไว้ว่า|หน่อยว่า|หน่อย)?\s*(.+)$/.exec(text);
  if (memorySave?.[1]) return { type: "memory_save", content: memorySave[1].trim() };

  const noteDelete = /^(?:ช่วย)?(?:ลบโน้ต|ลบบันทึก)\s*(.*)$/.exec(text);
  if (noteDelete) return { type: "note_delete", query: (noteDelete[1] ?? "").trim() };
  if (/รายการโน้ต|โน้ตทั้งหมด|มีโน้ตอะไร|จดอะไรไว้|บันทึกทั้งหมด/.test(text)) return { type: "note_list" };
  const noteSearch = /^(?:ช่วย)?(?:หาโน้ต|ค้นโน้ต|โน้ตเรื่อง|ค้นบันทึก|หาบันทึก)\s*(.*)$/.exec(text);
  if (noteSearch) {
    const query = (noteSearch[1] ?? "").trim();
    return query ? { type: "note_search", query } : { type: "note_list" };
  }
  const noteSave = /^(?:ช่วย)?(?:จดไว้|จดโน้ต|บันทึกไว้|เขียนโน้ต)(?:ว่า|ไว้ว่า)?\s*(.+)$/.exec(text) ?? /^โน้ต\s*[:：]\s*(.+)$/.exec(text);
  if (noteSave?.[1]) return { type: "note_save", content: noteSave[1].trim() };

  const images = /^(?:ช่วย)?(?:หารูป|ค้นรูป|ดูรูป)\s*(.*)$/.exec(text);
  if (images) return { type: "asset_search", kind: "image", query: (images[1] ?? "").trim() };
  const files = /^(?:ช่วย)?(?:หาไฟล์|ค้นไฟล์|ไฟล์เรื่อง)\s*(.*)$/.exec(text);
  if (files) return { type: "asset_search", kind: "file", query: (files[1] ?? "").trim() };

  if (/^(?:ค้นหา|หาข้อมูล|เช็กเน็ต|เช็คเน็ต|\/search)\s+\S/i.test(text) && wantsLiveInfo(text)) {
    return { type: "chat" };
  }

  const searchAll = /^(?:ช่วย)?(?:ค้นหา|หาให้หน่อย|ช่วยหา)\s+(.+)$/.exec(text);
  if (searchAll?.[1]) return { type: "search_all", query: searchAll[1].trim() };

  if (isCurrentDateTimeAsk(text)) return { type: "datetime" };

  const reminder = parseReminder(text, now);
  if (reminder.kind === "ok") return { type: "reminder_create", draft: reminder.draft };
  if (reminder.kind === "needs_time") return { type: "reminder_needs_time", text: reminder.text, urgent: reminder.urgent || isUrgentText(text) };

  return { type: "chat" };
}

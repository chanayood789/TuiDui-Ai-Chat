import type { ReminderRecord } from "@/src/db/types";
import type { LineMessage, LinePostbackAction } from "@/src/line/types";

export function textMessage(text: string): LineMessage {
  const trimmed = text.trim().slice(0, 4900);
  return { type: "text", text: trimmed || "ค่ะ" };
}

export function reminderNotice(reminder: Pick<ReminderRecord, "id" | "text" | "urgent">): LineMessage {
  const body = `${reminder.urgent ? "ด่วน " : ""}${reminder.text}`.trim().slice(0, 150) || "มีเรื่องต้องทำค่ะ";
  return {
    type: "template",
    altText: `เตือน: ${reminder.text}`.slice(0, 400),
    template: {
      type: "buttons",
      title: reminder.urgent ? "ด่วน ห้ามพลาด" : "ถึงเวลาแล้วค่ะ",
      text: body,
      actions: [
        { type: "postback", label: "เรียบร้อย", data: `a=done&id=${reminder.id}`, displayText: "เรียบร้อย" },
        { type: "postback", label: "เลื่อน 1 ชม.", data: `a=snooze&id=${reminder.id}`, displayText: "เลื่อน 1 ชม." },
      ],
    },
  };
}

export function wipeConfirmMessage(): LineMessage {
  return {
    type: "template",
    altText: "ยืนยันลบข้อมูลทั้งหมด",
    template: {
      type: "confirm",
      text: "ลบข้อมูลทั้งหมดของตุ๋ยดุ้ยไหมคะ? ลบแล้วกู้คืนไม่ได้ค่ะ",
      actions: [
        { type: "postback", label: "ลบทั้งหมด", data: "a=wipe_yes", displayText: "ลบทั้งหมด" },
        { type: "postback", label: "ยกเลิก", data: "a=wipe_no", displayText: "ยกเลิก" },
      ],
    },
  };
}

export function parsePostback(data: string): { action: string; id?: string } {
  const params = new URLSearchParams(data);
  const id = params.get("id") ?? undefined;
  return { action: params.get("a") ?? "", id };
}

export function messagePlainText(message: LineMessage): string {
  if (message.type === "text") return message.text;
  return message.template.text;
}

export type { LinePostbackAction };

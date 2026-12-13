/**
 * Same urgency scale as the LINE Flex reminder card.
 * Red: persisted `urgent`, or the strongest phrases.
 * Orange: สำคัญ / ปานกลาง. Blue: everything else.
 *
 * The Thai phrases ignore a leading "ไม่" (ไม่ด่วน, ไม่สำคัญ) without using
 * lookbehind, so the check also runs in older in-app browsers.
 */
const NEGATION = "ไม่";
const CRITICAL_THAI = "ด่วนที่สุด|ด่วนมาก|ด่วน|ห้ามพลาด|ต้องไม่พลาด|สำคัญมาก";
const IMPORTANT_THAI = "สำคัญ|ปานกลาง";
const CRITICAL_EN = /\b(?:critical|urgent)\b/i;
const IMPORTANT_EN = /\b(?:important|medium|high)\b/i;

export type ReminderUrgency = "urgent" | "important" | "normal";

function hasUnnegatedThai(text: string, source: string): boolean {
  for (const match of text.matchAll(new RegExp(source, "g"))) {
    const index = match.index ?? 0;
    if (index >= NEGATION.length && text.startsWith(NEGATION, index - NEGATION.length)) continue;
    return true;
  }
  return false;
}

export function classifyReminderUrgency(input: { urgent?: boolean; text?: string | null }): ReminderUrgency {
  const text = input.text ?? "";
  if (input.urgent || hasUnnegatedThai(text, CRITICAL_THAI) || CRITICAL_EN.test(text)) return "urgent";
  if (hasUnnegatedThai(text, IMPORTANT_THAI) || IMPORTANT_EN.test(text)) return "important";
  return "normal";
}

export const REMINDER_URGENCY_LABEL: Record<ReminderUrgency, string> = {
  urgent: "ด่วน",
  important: "สำคัญ",
  normal: "ทั่วไป",
};

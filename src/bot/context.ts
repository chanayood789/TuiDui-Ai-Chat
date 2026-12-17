import type { MessageRecord } from "@/src/db/types";

const CONTEXT_REFERENCES = [
  "อันนี้", "อันนั้น", "อันไหน", "มัน", "อีกอัน", "อีกตัว", "ตัวอื่น", "ตัวไหน",
  "แบบเดิม", "เหมือนเดิม", "ต่อเลย", "ทำต่อ", "เอาอีก", "ขยายความ", "อย่างนั้น",
  "this", "that", "it", "those", "same", "another", "continue", "what about",
];

/** Only borrow earlier user turns when the latest message refers back to prior context. */
export function isContextDependentFollowUp(text: string): boolean {
  const normalized = text.normalize("NFC").toLocaleLowerCase().replace(/\s+/gu, " ").trim();
  if (!normalized || normalized.length > 120) return false;
  return CONTEXT_REFERENCES.some((reference) => normalized.includes(reference));
}

export function buildContextQuery(
  currentText: string,
  recentMessages: Array<Pick<MessageRecord, "role" | "content">>,
): string {
  const current = currentText.normalize("NFC").trim();
  if (!isContextDependentFollowUp(current)) return current.slice(0, 3000);
  const previousUserTurns = recentMessages
    .filter((message) => message.role === "user")
    .slice(-2)
    .map((message) => message.content.trim())
    .filter(Boolean);
  return [...previousUserTurns, current].join(" ").slice(0, 3000);
}

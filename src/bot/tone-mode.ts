import type { TalkTone } from "@/src/db/types";
import { normalizeUtterance } from "@/src/reminders/parse";

const BESTIE = new Set([
  "เปลี่ยนเป็นโหมดมึงกู",
  "เปลี่ยนเป็นโหมดมึง-กู",
  "เปลี่ยนโหมดมึงกู",
  "เปลี่ยนโหมดเป็นมึงกู",
  "เปลี่ยนเป็นโหมดสนิทที่สุด",
  "เปลี่ยนโหมดเป็นสนิทที่สุด",
  "เปลี่ยนเป็นสนิทที่สุด",
  "โหมดสนิทที่สุด",
  "โหมดสนิทที่สุด(มึง-กู)",
  "โหมดสนิทที่สุด(มึงกู)",
  "สนิทที่สุด",
  "สนิทที่สุด(มึง-กู)",
  "โหมดมึงกู",
  "โหมดมึง-กู",
  "พูดมึงกูได้",
  "พูดมึงกู",
  "พูดแบบมึงกู",
  "คุยแบบมึงกู",
  "คุยแบบมึง-กู",
  "คุยแบบสนิทที่สุด",
  "ใช้โหมดมึงกู",
  "เปิดโหมดมึงกู",
  "เปิดโหมดสนิทที่สุด",
]);

const FRIENDLY = new Set([
  "เปลี่ยนเป็นโหมดสุภาพ",
  "เปลี่ยนโหมดเป็นสุภาพ",
  "โหมดสุภาพ",
  "เลิกพูดมึงกู",
  "เลิกคุยมึงกู",
  "เลิกพูดแบบมึงกู",
  "โหมดปกติ",
  "เปลี่ยนเป็นโหมดปกติ",
  "เปลี่ยนโหมดเป็นปกติ",
  "กลับไปโหมดปกติ",
  "กลับโหมดปกติ",
  "กลับไปโหมดสุภาพ",
  "คุยแบบสุภาพ",
  "พูดสุภาพ",
  "พูดแบบสุภาพ",
  "ใช้โหมดสุภาพ",
  "เปิดโหมดปกติ",
  "เปิดโหมดสุภาพ",
]);

const CLOSE = new Set([
  "โหมดเพื่อนสนิท",
  "เปลี่ยนเป็นโหมดเพื่อนสนิท",
  "เปลี่ยนโหมดเป็นเพื่อนสนิท",
  "คุยแบบเพื่อนสนิท",
  "พูดแบบเพื่อนสนิท",
  "ใช้โหมดเพื่อนสนิท",
  "เปิดโหมดเพื่อนสนิท",
]);

function tokenTone(token: string): TalkTone | null {
  const key = token.toLowerCase().replace(/\s+/g, "");
  if (key === "bestie" || key === "มึงกู" || key === "มึง-กู" || key === "สนิทที่สุด") return "bestie";
  if (key === "friendly" || key === "polite" || key === "สุภาพ" || key === "ปกติ") return "friendly";
  if (key === "close" || key === "เพื่อนสนิท") return "close";
  return null;
}

function toneKey(spaced: string): string {
  let text = spaced.replace(/\s+/g, "").replace(/^(?:ตุ๋ยดุ้ย)?(?:ช่วย)?/, "");
  for (let i = 0; i < 6; i += 1) {
    const next = text.replace(/(?:นะคะ|นะครับ|ได้ไหม|ได้มั้ย|ค่ะ|คะ|ครับ|หน่อย|เลย|ว่ะ|เว้ย|จ้า|จ้ะ|นะ|ไหม|มั้ย|ที|ดิ)$/u, "");
    if (next === text) break;
    text = next;
  }
  return text;
}

/** Whole-message tone switches. A longer sentence that only mentions a mode stays chat. */
export function detectToneCommand(raw: string): TalkTone | null {
  const spaced = normalizeUtterance(raw)
    .replace(/[?？!！.。~～]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!spaced) return null;
  const slashSource = spaced.replace(/(?:\s*(?:นะคะ|นะครับ|ค่ะ|คะ|ครับ|นะ|หน่อย|เลย))+$/u, "").trim();
  const slash = /^\/(?:mode|tone)\s+(\S+)$/i.exec(slashSource);
  if (slash?.[1]) return tokenTone(slash[1]);
  const key = toneKey(spaced);
  if (BESTIE.has(key)) return "bestie";
  if (FRIENDLY.has(key)) return "friendly";
  if (CLOSE.has(key)) return "close";
  return null;
}

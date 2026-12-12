import type { Recurrence } from "@/src/db/types";
import { addBkkDays, bkkParts, formatHm } from "@/src/time/bangkok";
import { nextRegularAfter, resolveWeekday } from "@/src/reminders/schedule";

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";

const THAI_NUMBERS: Array<[string, number]> = [
  ["สามสิบเอ็ด", 31],
  ["ยี่สิบเก้า", 29],
  ["ยี่สิบแปด", 28],
  ["ยี่สิบเจ็ด", 27],
  ["ยี่สิบหก", 26],
  ["ยี่สิบห้า", 25],
  ["ยี่สิบสี่", 24],
  ["ยี่สิบสาม", 23],
  ["ยี่สิบสอง", 22],
  ["ยี่สิบเอ็ด", 21],
  ["สามสิบ", 30],
  ["ยี่สิบ", 20],
  ["สิบเก้า", 19],
  ["สิบแปด", 18],
  ["สิบเจ็ด", 17],
  ["สิบหก", 16],
  ["สิบห้า", 15],
  ["สิบสี่", 14],
  ["สิบสาม", 13],
  ["สิบสอง", 12],
  ["สิบเอ็ด", 11],
  ["สิบ", 10],
  ["เก้า", 9],
  ["แปด", 8],
  ["เจ็ด", 7],
  ["หก", 6],
  ["ห้า", 5],
  ["สี่", 4],
  ["สาม", 3],
  ["สอง", 2],
  ["หนึ่ง", 1],
  ["เอ็ด", 1],
  ["ศูนย์", 0],
];

const NUM_SRC = `${THAI_NUMBERS.map(([word]) => word).join("|")}|\\d{1,2}`;
const WEEKDAY_SRC = "อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัสบดี|พฤหัส|ศุกร์|เสาร์";

const WEEKDAY_INDEX: Record<string, number> = {
  อาทิตย์: 0,
  จันทร์: 1,
  อังคาร: 2,
  พุธ: 3,
  พฤหัสบดี: 4,
  พฤหัส: 4,
  ศุกร์: 5,
  เสาร์: 6,
};

const PERIODS: Record<string, [number, number]> = {
  เช้าตรู่: [7, 0],
  เช้า: [8, 0],
  สาย: [10, 0],
  บ่าย: [13, 0],
  เย็น: [18, 0],
  ค่ำ: [19, 0],
  ดึก: [21, 0],
  กลางคืน: [21, 0],
};

const CUE_SRC = "ตั้งเตือน|ช่วยเตือน|แจ้งเตือน|เตือนฉัน|เตือนเรา|อย่าให้ลืม|อย่าลืม|เตือน";
const URGENT_SRC = "ห้ามพลาด|ต้องไม่พลาด|สำคัญมาก|ด่วนมาก|ด่วน|urgent";

export interface ReminderDraft {
  text: string;
  urgent: boolean;
  nextFireAt: Date;
  recurrence: Recurrence | null;
  hour: number;
  minute: number;
  weekday: number | null;
  dayOfMonth: number | null;
}

export type ParseReminderResult =
  | { kind: "none" }
  | { kind: "needs_time"; text: string; urgent: boolean }
  | { kind: "ok"; draft: ReminderDraft };

interface Span {
  start: number;
  end: number;
}

interface TimeHit extends Span {
  hour: number;
  minute: number;
  raw: string;
  score: number;
}

interface DateHit extends Span {
  raw: string;
  score: number;
  kind: "offset" | "weekday" | "dom";
  days?: number;
  weekday?: number;
  modifier?: "plain" | "this" | "next";
  day?: number;
}

interface RecHit extends Span {
  raw: string;
  recurrence: Recurrence;
  weekday: number | null;
  dayOfMonth: number | null;
}

export interface ParsedSchedule {
  nextFireAt: Date;
  recurrence: Recurrence | null;
  hour: number;
  minute: number;
  weekday: number | null;
  dayOfMonth: number | null;
  spans: Span[];
}

export function normalizeUtterance(input: string): string {
  let text = input.normalize("NFC").replace(/\u00a0/g, " ");
  for (let i = 0; i < THAI_DIGITS.length; i += 1) {
    text = text.replaceAll(THAI_DIGITS[i]!, String(i));
  }
  return text.replace(/[ \t]+/g, " ").trim();
}

export function parseThaiNumber(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  return THAI_NUMBERS.find(([word]) => word === token)?.[1] ?? null;
}

export function parseClockTime(text: string): string | null {
  const normalized = normalizeUtterance(text);
  const clock = new RegExp(`(?<!\\d)(${NUM_SRC})\\s*[:.]\\s*(\\d{2})(?!\\d)`).exec(normalized);
  if (clock?.[1] && clock[2]) {
    const hour = parseThaiNumber(clock[1]);
    const minute = Number(clock[2]);
    if (hour != null && hour <= 23 && minute <= 59) return formatHm(hour, minute);
  }
  const hourOnly = new RegExp(`(${NUM_SRC})\\s*โมง`).exec(normalized);
  if (hourOnly?.[1]) {
    const hour = parseThaiNumber(hourOnly[1]);
    if (hour != null && hour <= 23) return formatHm(hour, 0);
  }
  return null;
}

function matchAll(text: string, source: string): RegExpMatchArray[] {
  return [...text.matchAll(new RegExp(source, "gi"))];
}

function pushTime(hits: TimeHit[], match: RegExpMatchArray, hour: number, minute: number, score: number): void {
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return;
  const raw = match[0];
  const start = match.index ?? 0;
  hits.push({
    start,
    end: start + raw.length,
    hour,
    minute: minute === 0 && raw.includes("ครึ่ง") ? 30 : minute,
    raw,
    score,
  });
}

function collectTimes(text: string): TimeHit[] {
  const hits: TimeHit[] = [];

  for (const match of matchAll(text, `(?<!\\d)(\\d{1,2})\\s*[:.]\\s*(\\d{2})(?!\\d)`)) {
    pushTime(hits, match, Number(match[1]), Number(match[2]), 100);
  }

  for (const match of matchAll(text, `(${NUM_SRC})\\s*นาฬิกา(?:\\s*(${NUM_SRC})\\s*นาที)?(?:\\s*ครึ่ง)?`)) {
    const hour = parseThaiNumber(match[1] ?? "");
    const minute = match[2] ? parseThaiNumber(match[2]) : 0;
    if (hour == null || minute == null) continue;
    const adjusted = /นาฬิกาเย็น/.test(match[0]) && hour <= 11 ? hour + 12 : hour;
    pushTime(hits, match, adjusted, minute, 92);
  }

  for (const match of matchAll(text, "เที่ยงคืน(?:\\s*ครึ่ง)?")) {
    pushTime(hits, match, 0, 0, 88);
  }

  for (const match of matchAll(text, `ตี\\s*(${NUM_SRC})(?:\\s*ครึ่ง)?`)) {
    const hour = parseThaiNumber(match[1] ?? "");
    if (hour == null || hour < 1 || hour > 5) continue;
    pushTime(hits, match, hour, 0, 86);
  }

  for (const match of matchAll(text, `(${NUM_SRC})\\s*ทุ่ม(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 5) continue;
    pushTime(hits, match, 18 + n, 0, 86);
  }

  for (const match of matchAll(text, `(${NUM_SRC})\\s*โมงเย็น(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 6) continue;
    pushTime(hits, match, 12 + n, 0, 86);
  }

  for (const match of matchAll(text, `บ่าย\\s*(${NUM_SRC})\\s*โมง(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 6) continue;
    pushTime(hits, match, 12 + n, 0, 86);
  }

  for (const match of matchAll(text, `เช้า\\s*(${NUM_SRC})\\s*โมง(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 11) continue;
    pushTime(hits, match, n, 0, 84);
  }

  for (const match of matchAll(text, `(${NUM_SRC})\\s*โมงเช้า(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 11) continue;
    pushTime(hits, match, n, 0, 84);
  }

  for (const match of matchAll(text, "บ่ายโมง(?:\\s*ครึ่ง)?")) {
    pushTime(hits, match, 13, 0, 82);
  }

  for (const match of matchAll(text, `บ่าย\\s*(${NUM_SRC})(?:\\s*ครึ่ง)?`)) {
    const n = parseThaiNumber(match[1] ?? "");
    if (n == null || n < 1 || n > 6) continue;
    pushTime(hits, match, 12 + n, 0, 80);
  }

  for (const match of matchAll(text, "เที่ยง(?!คืน)(?:\\s*ครึ่ง)?")) {
    pushTime(hits, match, 12, 0, 70);
  }

  for (const match of matchAll(text, "(เช้าตรู่|เช้า|สาย|บ่าย|เย็น|ค่ำ|ดึก|กลางคืน)(?!โมง)")) {
    const period = PERIODS[match[1] ?? ""];
    if (!period) continue;
    pushTime(hits, match, period[0], period[1], 40);
  }

  return hits;
}

function bestTime(hits: TimeHit[]): TimeHit | null {
  return [...hits].sort((a, b) => b.score - a.score || b.raw.length - a.raw.length || a.start - b.start)[0] ?? null;
}

function collectRecurrence(text: string): RecHit[] {
  const hits: RecHit[] = [];
  for (const match of matchAll(text, `ทุกๆ?\\s*วัน(${WEEKDAY_SRC})`)) {
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      recurrence: "weekly",
      weekday: WEEKDAY_INDEX[match[1] ?? ""] ?? null,
      dayOfMonth: null,
    });
  }
  for (const match of matchAll(text, `ทุกๆ?\\s*วันที่\\s*(${NUM_SRC})`)) {
    const day = parseThaiNumber(match[1] ?? "");
    if (day == null || day < 1 || day > 31) continue;
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      recurrence: "monthly",
      weekday: null,
      dayOfMonth: day,
    });
  }
  for (const match of matchAll(text, `ทุกๆ?\\s*เดือน(?:\\s*วันที่\\s*(${NUM_SRC}))?`)) {
    const day = match[1] ? parseThaiNumber(match[1]) : null;
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      recurrence: "monthly",
      weekday: null,
      dayOfMonth: day,
    });
  }
  for (const match of matchAll(text, `ทุกๆ?\\s*วัน(?!${WEEKDAY_SRC}|ที่)`)) {
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      recurrence: "daily",
      weekday: null,
      dayOfMonth: null,
    });
  }
  for (const match of matchAll(text, "ทุกๆ?\\s*สัปดาห์")) {
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      recurrence: "weekly",
      weekday: null,
      dayOfMonth: null,
    });
  }
  return hits.sort((a, b) => b.raw.length - a.raw.length || a.start - b.start);
}

function bestRecurrence(hits: RecHit[]): RecHit | null {
  const kept: RecHit[] = [];
  for (const hit of hits) {
    if (kept.some((item) => hit.start < item.end && hit.end > item.start)) continue;
    kept.push(hit);
  }
  return kept[0] ?? null;
}

function collectDates(text: string): DateHit[] {
  const hits: DateHit[] = [];
  for (const match of matchAll(text, "มะรืนนี้|วันมะรืน|มะรืน")) {
    const start = match.index ?? 0;
    hits.push({ start, end: start + match[0].length, raw: match[0], score: 60, kind: "offset", days: 2 });
  }
  for (const match of matchAll(text, "พรุ่งนี้")) {
    const start = match.index ?? 0;
    hits.push({ start, end: start + match[0].length, raw: match[0], score: 60, kind: "offset", days: 1 });
  }
  for (const match of matchAll(text, "วันนี้")) {
    const start = match.index ?? 0;
    hits.push({ start, end: start + match[0].length, raw: match[0], score: 55, kind: "offset", days: 0 });
  }
  for (const match of matchAll(text, `(?:วัน)?(${WEEKDAY_SRC})(นี้|หน้า)?`)) {
    const name = match[1] ?? "";
    const modifier = match[2] === "หน้า" ? "next" : match[2] === "นี้" ? "this" : "plain";
    const start = match.index ?? 0;
    hits.push({
      start,
      end: start + match[0].length,
      raw: match[0],
      score: modifier === "next" ? 64 : 58,
      kind: "weekday",
      weekday: WEEKDAY_INDEX[name],
      modifier,
    });
  }
  for (const match of matchAll(text, `วันที่\\s*(${NUM_SRC})`)) {
    const day = parseThaiNumber(match[1] ?? "");
    if (day == null || day < 1 || day > 31) continue;
    const start = match.index ?? 0;
    hits.push({ start, end: start + match[0].length, raw: match[0], score: 66, kind: "dom", day });
  }
  return hits;
}

function overlaps(span: Span, other: Span): boolean {
  return span.start < other.end && span.end > other.start;
}

function bestDate(hits: DateHit[], blocked: Span[]): DateHit | null {
  return (
    [...hits]
      .filter((hit) => !blocked.some((span) => overlaps(hit, span)))
      .sort((a, b) => b.score - a.score || b.raw.length - a.raw.length || a.start - b.start)[0] ?? null
  );
}

function cueSpans(text: string): Span[] {
  return matchAll(text, CUE_SRC).map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
}

function urgentSpans(text: string): Span[] {
  return matchAll(text, URGENT_SRC).map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
}

function hasCue(text: string): boolean {
  return new RegExp(CUE_SRC, "i").test(text);
}

export function isUrgentText(text: string): boolean {
  return new RegExp(URGENT_SRC, "i").test(text);
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (!last || span.start > last.end) merged.push({ ...span });
    else last.end = Math.max(last.end, span.end);
  }
  return merged;
}

function cutSpans(text: string, spans: Span[]): string {
  let out = text;
  for (const span of [...mergeSpans(spans)].reverse()) {
    out = out.slice(0, span.start) + out.slice(span.end);
  }
  return out;
}

function cleanTask(text: string): string {
  let value = text.replace(/\s+/g, " ").trim();
  const leading = /^(?:ช่วย|ขอ|รบกวน|หน่อย|ที|ว่า|ให้|เรื่อง|ตอน|เวลา|ด้วย|นะคะ|นะครับ|นะ|ค่ะ|คะ|ครับ)\s+/;
  const trailing = /\s+(?:นะคะ|นะครับ|ด้วยนะ|หน่อยนะ|หน่อย|ด้วย|นะ|ค่ะ|คะ|ครับ)$/;
  for (let i = 0; i < 4; i += 1) {
    const next = value.replace(leading, "").replace(trailing, "").trim();
    if (next === value) break;
    value = next;
  }
  return value.replace(/^[:\-–—]+/, "").trim();
}

export function parseSchedule(text: string, now: Date): ParsedSchedule | null {
  const normalized = normalizeUtterance(text);
  const recurrence = bestRecurrence(collectRecurrence(normalized));
  const time = bestTime(collectTimes(normalized));
  const date = bestDate(collectDates(normalized), recurrence ? [recurrence] : []);
  if (!recurrence && !time && !date) return null;

  const hour = time?.hour ?? 9;
  const minute = time?.minute ?? 0;
  let weekday = recurrence?.weekday ?? null;
  let dayOfMonth = recurrence?.dayOfMonth ?? null;
  let nextFireAt: Date;

  if (recurrence?.recurrence === "weekly" && weekday == null) {
    weekday = date?.kind === "weekday" && date.weekday != null ? date.weekday : bkkParts(now).weekday;
  }
  if (recurrence?.recurrence === "monthly" && dayOfMonth == null) {
    dayOfMonth = date?.kind === "dom" && date.day != null ? date.day : bkkParts(now).day;
  }

  if (recurrence) {
    nextFireAt = nextRegularAfter(
      { recurrence: recurrence.recurrence, hour, minute, weekday, dayOfMonth },
      now,
    );
  } else if (date?.kind === "offset") {
    nextFireAt = addBkkDays(now, date.days ?? 0, hour, minute);
    if (nextFireAt.getTime() <= now.getTime()) nextFireAt = addBkkDays(nextFireAt, 1, hour, minute);
  } else if (date?.kind === "weekday" && date.weekday != null) {
    nextFireAt = resolveWeekday(now, date.weekday, date.modifier ?? "plain", hour, minute);
  } else if (date?.kind === "dom" && date.day != null) {
    dayOfMonth = date.day;
    nextFireAt = nextRegularAfter({ recurrence: "monthly", hour, minute, weekday: null, dayOfMonth: date.day }, now);
    dayOfMonth = null;
  } else {
    nextFireAt = addBkkDays(now, 0, hour, minute);
    if (nextFireAt.getTime() <= now.getTime()) nextFireAt = addBkkDays(nextFireAt, 1, hour, minute);
  }

  const spans: Span[] = [];
  if (time) spans.push(time);
  if (date) spans.push(date);
  if (recurrence) spans.push(recurrence);
  return {
    nextFireAt,
    recurrence: recurrence?.recurrence ?? null,
    hour,
    minute,
    weekday: recurrence ? weekday : null,
    dayOfMonth: recurrence?.recurrence === "monthly" ? dayOfMonth : null,
    spans,
  };
}

export function cleanTaskFromSchedule(text: string, spans: Span[]): string {
  return cleanTask(cutSpans(normalizeUtterance(text), spans));
}

export function parseReminder(text: string, now: Date): ParseReminderResult {
  const normalized = normalizeUtterance(text);
  const cued = hasCue(normalized);
  const schedule = parseSchedule(normalized, now);
  if (!cued && !schedule?.recurrence) return { kind: "none" };
  const urgent = isUrgentText(normalized);
  const removable = [...cueSpans(normalized), ...urgentSpans(normalized), ...(schedule?.spans ?? [])];
  const task = cleanTask(cutSpans(normalized, removable)) || "เตือนความจำ";
  if (!schedule) return { kind: "needs_time", text: task, urgent };
  return {
    kind: "ok",
    draft: {
      text: task,
      urgent,
      nextFireAt: schedule.nextFireAt,
      recurrence: schedule.recurrence,
      hour: schedule.hour,
      minute: schedule.minute,
      weekday: schedule.weekday,
      dayOfMonth: schedule.dayOfMonth,
    },
  };
}

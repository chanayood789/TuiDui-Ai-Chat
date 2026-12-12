/** Asia/Bangkok is UTC+7 year-round (no daylight saving). */
const OFFSET_MS = 7 * 60 * 60 * 1000;

export const WEEKDAY_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"] as const;

export const MONTH_TH = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
] as const;

export interface BkkParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

export function bkkParts(date: Date): BkkParts {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay(),
  };
}

export function bkkDateTime(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS);
}

export function addBkkDays(from: Date, days: number, hour: number, minute: number): Date {
  const p = bkkParts(from);
  const utc = new Date(Date.UTC(p.year, p.month - 1, p.day + days, hour, minute));
  return new Date(utc.getTime() - OFFSET_MS);
}

export function atBkkTime(from: Date, hour: number, minute: number): Date {
  const p = bkkParts(from);
  return bkkDateTime(p.year, p.month, p.day, hour, minute);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function clampDay(year: number, month: number, day: number): number {
  return Math.min(Math.max(day, 1), daysInMonth(year, month));
}

export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function formatHm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatBkk(date: Date): string {
  const p = bkkParts(date);
  const dd = String(p.day).padStart(2, "0");
  const mm = String(p.month).padStart(2, "0");
  const hh = String(p.hour).padStart(2, "0");
  const mi = String(p.minute).padStart(2, "0");
  return `วัน${WEEKDAY_TH[p.weekday]} ${dd}/${mm}/${p.year} ${hh}:${mi} น.`;
}

/** Exact Asia/Bangkok clock in Thai, with the Buddhist Era year (พ.ศ. = ค.ศ. + 543). */
export function formatBkkFullThai(date: Date): string {
  const p = bkkParts(date);
  const hh = String(p.hour).padStart(2, "0");
  const mi = String(p.minute).padStart(2, "0");
  return `วัน${WEEKDAY_TH[p.weekday]}ที่ ${p.day} ${MONTH_TH[p.month - 1]} ${p.year + 543} (ค.ศ. ${p.year}) เวลา ${hh}:${mi} น.`;
}

export function formatBkkDateKey(date: Date): string {
  const p = bkkParts(date);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Calendar label such as `อาทิตย์ 13 ธันวาคม`. */
export function formatThaiDay(date: Date): string {
  const p = bkkParts(date);
  return `${WEEKDAY_TH[p.weekday]} ${p.day} ${MONTH_TH[p.month - 1]}`;
}

export function timeOfDayGreeting(date: Date): string {
  const hour = bkkParts(date).hour;
  if (hour >= 5 && hour < 12) return "สวัสดีตอนเช้า";
  if (hour >= 12 && hour < 17) return "สวัสดีตอนบ่าย";
  if (hour >= 17 && hour < 21) return "สวัสดีตอนเย็น";
  return "สวัสดีตอนค่ำ";
}

export function dateKeyWeekday(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
}

export function bkkMinutesOfDay(date: Date): number {
  const p = bkkParts(date);
  return p.hour * 60 + p.minute;
}

export function parseHm(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** Monday-start week key in Bangkok, used for "ศุกร์นี้" vs "ศุกร์หน้า". */
export function bkkMondayKey(date: Date): string {
  const p = bkkParts(date);
  const back = (p.weekday + 6) % 7;
  const monday = addBkkDays(date, -back, 12, 0);
  return formatBkkDateKey(monday);
}

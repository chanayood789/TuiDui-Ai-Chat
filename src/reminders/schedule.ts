import {
  addBkkDays,
  addMonths,
  atBkkTime,
  bkkDateTime,
  bkkMondayKey,
  bkkParts,
  clampDay,
} from "@/src/time/bangkok";
import type { Recurrence } from "@/src/db/types";

export interface ScheduleRule {
  recurrence: Recurrence;
  hour: number;
  minute: number;
  weekday: number | null;
  dayOfMonth: number | null;
}

/** Next slot strictly after `after` for a daily, weekly, or monthly rule. */
export function nextRegularAfter(rule: ScheduleRule, after: Date): Date {
  if (rule.recurrence === "daily") {
    let candidate = atBkkTime(after, rule.hour, rule.minute);
    if (candidate.getTime() <= after.getTime()) {
      candidate = addBkkDays(candidate, 1, rule.hour, rule.minute);
    }
    return candidate;
  }

  if (rule.recurrence === "weekly") {
    const target = rule.weekday ?? bkkParts(after).weekday;
    const delta = (target - bkkParts(after).weekday + 7) % 7;
    let candidate = addBkkDays(after, delta, rule.hour, rule.minute);
    if (candidate.getTime() <= after.getTime()) {
      candidate = addBkkDays(candidate, 7, rule.hour, rule.minute);
    }
    return candidate;
  }

  const day = rule.dayOfMonth ?? bkkParts(after).day;
  const parts = bkkParts(after);
  let candidate = bkkDateTime(parts.year, parts.month, clampDay(parts.year, parts.month, day), rule.hour, rule.minute);
  if (candidate.getTime() <= after.getTime()) {
    const next = addMonths(parts.year, parts.month, 1);
    candidate = bkkDateTime(next.year, next.month, clampDay(next.year, next.month, day), rule.hour, rule.minute);
  }
  return candidate;
}

/** Move one interval forward from the scheduled instant, then skip missed slots. */
export function advanceRecurrence(rule: ScheduleRule, scheduled: Date, now: Date): Date {
  let next: Date;
  if (rule.recurrence === "daily") {
    next = addBkkDays(scheduled, 1, rule.hour, rule.minute);
  } else if (rule.recurrence === "weekly") {
    next = addBkkDays(scheduled, 7, rule.hour, rule.minute);
  } else {
    const parts = bkkParts(scheduled);
    const shifted = addMonths(parts.year, parts.month, 1);
    const day = rule.dayOfMonth ?? parts.day;
    next = bkkDateTime(shifted.year, shifted.month, clampDay(shifted.year, shifted.month, day), rule.hour, rule.minute);
  }
  if (next.getTime() <= now.getTime()) return nextRegularAfter(rule, now);
  return next;
}

/**
 * "ศุกร์หน้า" means the Friday of the following week when this week's Friday
 * is still ahead. If that weekday has already passed, it is the upcoming one.
 */
export function resolveWeekday(
  now: Date,
  targetDow: number,
  modifier: "plain" | "this" | "next",
  hour: number,
  minute: number,
): Date {
  const today = bkkParts(now).weekday;
  let delta = (targetDow - today + 7) % 7;
  if (modifier === "next") {
    const upcoming = delta === 0 ? 7 : delta;
    const candidate = addBkkDays(now, upcoming, hour, minute);
    if (bkkMondayKey(now) === bkkMondayKey(candidate)) {
      return addBkkDays(now, upcoming + 7, hour, minute);
    }
    return candidate;
  }
  let candidate = addBkkDays(now, delta, hour, minute);
  if (candidate.getTime() <= now.getTime()) {
    candidate = addBkkDays(now, delta + 7, hour, minute);
  }
  return candidate;
}

export type CronFreshness = { status: "healthy" | "stale" | "unknown"; ageSeconds: number | null; staleAfterSeconds: number };

/** Vercel Hobby schedules this app's Cron jobs daily; allow a 2-hour execution grace window. */
export const DEFAULT_CRON_STALE_AFTER_SECONDS = 26 * 60 * 60;

export function getCronFreshness(
  lastCronAt: string | Date | null | undefined,
  now = new Date(),
  staleAfterSeconds = DEFAULT_CRON_STALE_AFTER_SECONDS,
): CronFreshness {
  if (!lastCronAt) return { status: "unknown", ageSeconds: null, staleAfterSeconds };
  const timestamp = lastCronAt instanceof Date ? lastCronAt.getTime() : Date.parse(lastCronAt);
  if (!Number.isFinite(timestamp)) return { status: "unknown", ageSeconds: null, staleAfterSeconds };
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - timestamp) / 1000));
  return { status: ageSeconds > staleAfterSeconds ? "stale" : "healthy", ageSeconds, staleAfterSeconds };
}

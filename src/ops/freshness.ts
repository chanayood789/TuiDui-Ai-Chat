export type CronFreshness = { status: "healthy" | "stale" | "unknown"; ageSeconds: number | null; staleAfterSeconds: number };

/** A minute-based external Cron should leave a recent execution record. */
export function getCronFreshness(
  lastCronAt: string | Date | null | undefined,
  now = new Date(),
  staleAfterSeconds = 180,
): CronFreshness {
  if (!lastCronAt) return { status: "unknown", ageSeconds: null, staleAfterSeconds };
  const timestamp = lastCronAt instanceof Date ? lastCronAt.getTime() : Date.parse(lastCronAt);
  if (!Number.isFinite(timestamp)) return { status: "unknown", ageSeconds: null, staleAfterSeconds };
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - timestamp) / 1000));
  return { status: ageSeconds > staleAfterSeconds ? "stale" : "healthy", ageSeconds, staleAfterSeconds };
}

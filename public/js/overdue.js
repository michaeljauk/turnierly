// A live match that runs longer than its time: most often a forgotten Abpfiff, which also holds
// back every expected time after it. The organiser overview and the helper page say so in two
// stages. Pure: no page, no clock. The forecast never guesses the end of such a match; only an
// Abpfiff ends it.

/** Minutes past its planned length when a live match gets the soft hint. */
export const SOFT_OVER_MINUTES = 5;

/** Minutes past its planned length when the hint asks whether Abpfiff was forgotten. */
export const CLEAR_OVER_MINUTES = 10;

const MINUTE_MS = 60_000;
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Minutes since 1970-01-01T00:00 of a wall-clock time, or NaN. */
function minutesOf(local) {
  const m = LOCAL_TIME.exec(local ?? "");
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) / MINUTE_MS;
}

/**
 * How long a live match runs and whether that is past its time: "soft" from
 * `SOFT_OVER_MINUTES` after its planned length, "clear" from `CLEAR_OVER_MINUTES`. Null for a
 * match that is not live, runs within its time, or has no recorded kick-off.
 *
 * @param {{ match: { status: string, stageId: string, startedAt?: string | null },
 *   stages: { id: string, matchMinutes: number }[], now: string | null }} input
 * @returns {{ level: "soft" | "clear", minutes: number } | null}
 */
export function overdue({ match, stages, now }) {
  if (match.status !== "live") return null;
  const minutes = minutesOf(now) - minutesOf(match.startedAt);
  const length = stages.find((s) => s.id === match.stageId)?.matchMinutes;
  if (!(minutes >= 0) || length === undefined) return null;
  if (minutes >= length + CLEAR_OVER_MINUTES) return { level: "clear", minutes };
  if (minutes >= length + SOFT_OVER_MINUTES) return { level: "soft", minutes };
  return null;
}

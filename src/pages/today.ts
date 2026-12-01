/** The default time zone of a new tournament. The create form and the settings use the same. */
export const DEFAULT_TIME_ZONE = "Europe/Vienna";

/** "YYYY-MM-DD" of an instant on the calendar of a time zone. */
export function dateIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

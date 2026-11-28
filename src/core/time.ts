import type { LocalDateTime } from "./types";

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** True for a valid wall-clock time "YYYY-MM-DDTHH:MM". */
export function isLocalDateTime(value: string): boolean {
  const m = LOCAL_DATE_TIME.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    h < 24 &&
    mi < 60
  );
}

/**
 * Adds minutes to a wall-clock time. The arithmetic is naive (no timezone): a tournament day
 * does not cross a daylight saving change in practice, and the view converts for display.
 */
export function addMinutes(start: LocalDateTime, minutes: number): LocalDateTime {
  if (!isLocalDateTime(start)) throw new RangeError(`invalid local time: ${start}`);
  const [datePart, timePart] = start.split("T") as [string, string];
  const [y, mo, d] = datePart.split("-").map(Number) as [number, number, number];
  const [h, mi] = timePart.split(":").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi + minutes));
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

/** Minutes since 1970-01-01T00:00 of a wall-clock time, for comparing and measuring. */
export function toMinutes(value: LocalDateTime): number {
  if (!isLocalDateTime(value)) throw new RangeError(`invalid local time: ${value}`);
  const [datePart, timePart] = value.split("T") as [string, string];
  const [y, mo, d] = datePart.split("-").map(Number) as [number, number, number];
  const [h, mi] = timePart.split(":").map(Number) as [number, number];
  return Date.UTC(y, mo - 1, d, h, mi) / 60_000;
}

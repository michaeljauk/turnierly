// Row maths of the full TV view. Pure, so that a test can run it without a page.

/** Smallest row height of the full view, the header row included, as a share of the screen height. */
export const MIN_ROW = 0.049;
/** Largest row height, so that a short plan does not become a few giant rows. */
export const MAX_ROW = 0.12;

/**
 * The room for the schedule in the full view.
 *
 * `room` and `screen` are in pixels. A portrait window (a phone) is not height-bound: the page
 * scrolls, so every match is shown and the rows keep their natural height (`perColumn` is "all").
 * Otherwise `perColumn` is how many rows fit per column at the smallest row height, and
 * `rowHeight` lets `rows` rows (header included) fill the card.
 *
 * `limit` caps the rows per column below what the smallest row height allows: the caller lowers it
 * when taller rows (names on two lines) do not fit.
 *
 * @param {{ room: number, screen: number, matchCount: number, portrait: boolean, limit?: number }} input
 * @returns {{ perColumn: number | "all", rows: number, rowHeight: number | null }}
 */
export function fullLayout({ room, screen, matchCount, portrait, limit = Infinity }) {
  if (portrait) return { perColumn: "all", rows: Math.max(1, matchCount), rowHeight: null };
  const perColumn = Math.max(1, Math.min(limit, Math.floor(room / (MIN_ROW * screen)) - 1));
  const rows = Math.max(1, Math.min(perColumn, Math.ceil(matchCount / 2)));
  return { perColumn, rows, rowHeight: Math.min(MAX_ROW * screen, room / (rows + 1)) };
}

/** True when every match is on the same field: the field column carries no information then. */
export const usesOneField = (matches) => new Set(matches.map((m) => m.field)).size <= 1;

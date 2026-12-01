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

/** Matches shown before the first open one, so that the latest results stay in view. */
const MATCHES_BEFORE_OPEN = 4;

/**
 * Index of the first match of the window. The first open (or live) match stays inside the window
 * at any column height: a window of `perColumn` rows holds `perColumn * 2` matches.
 *
 * @param {number} openIndex Index of the first match that is not final (the match count if none).
 * @param {number | "all"} perColumn
 */
export function windowStart(openIndex, perColumn) {
  const before =
    perColumn === "all" ? MATCHES_BEFORE_OPEN : Math.min(MATCHES_BEFORE_OPEN, perColumn * 2 - 1);
  return Math.max(0, openIndex - before);
}

/**
 * The rows per column that fit, estimated from one measured pass: the card holds `room` pixels,
 * the header row takes `header`, and the tallest drawn row (a name on two lines) needs `tallest`.
 * Fewer rows give every row more height, so the average row height would promise too much.
 * Always below the rows drawn, at least 1.
 *
 * @param {{ rows: number, room: number, header: number, tallest: number }} pass
 */
export function rowsThatFit({ rows, room, header, tallest }) {
  if (!(tallest > 0)) return Math.max(1, rows - 1);
  return Math.max(1, Math.min(rows - 1, Math.floor((room - header) / tallest)));
}

/** Changes whenever the full view must be laid out again. */
export function layoutKey({ version, width, height, matchCount, oneField, portrait }) {
  return [version, width, height, matchCount, oneField ? 1 : 0, portrait ? 1 : 0].join(":");
}

/**
 * Lays the full plan out. Draws once at the row height the card allows. If the tables then
 * overflow (names on two lines make rows taller), the rows that fit are estimated from the
 * measured height and the plan is drawn again, until it fits. Returns the number of passes.
 *
 * `measure(limit, matchCount)` gives the row maths, `draw(from, layout)` replaces the tables, and
 * `used()` returns `{ used, room, header, tallest }` in pixels for what was drawn.
 *
 * @param {{
 *   matchCount: number,
 *   openIndex: number,
 *   measure: (limit: number, matchCount: number) => ReturnType<typeof fullLayout>,
 *   draw: (from: number, layout: ReturnType<typeof fullLayout>) => void,
 *   used: () => { used: number, room: number, header: number, tallest: number },
 * }} input
 * @returns {number}
 */
export function settleFull({ matchCount, openIndex, measure, draw, used }) {
  const remaining = matchCount - windowStart(openIndex, "all");
  let limit = Infinity;
  for (let passes = 1; ; passes += 1) {
    const layout = measure(limit, remaining);
    draw(windowStart(openIndex, layout.perColumn), layout);
    if (layout.perColumn === "all" || layout.perColumn <= 1) return passes;
    const pass = used();
    if (pass.used <= pass.room + 1) return passes;
    limit = Math.min(layout.perColumn - 1, rowsThatFit({ rows: layout.rows, ...pass }));
  }
}

/**
 * What the drawn tables use of the card, in pixels: `used` from the top of the card content to the
 * lowest table edge, `room` the height of the card content, `header` the height of the header row
 * and `tallest` the height of the tallest body row. The plan fits when `used <= room`.
 *
 * @param {{ bottom: number }[]} tables Rects of the drawn tables.
 * @param {{ top: number, bottom: number }} card Rect of the card.
 * @param {{ top: number, bottom: number }} padding Padding of the card.
 * @param {{ header: { height: number }[], body: { height: number }[] }} rows Rects of the rows.
 */
export function tableUse(tables, card, padding, rows = { header: [], body: [] }) {
  const top = card.top + padding.top;
  const tallestOf = (rects) => rects.reduce((max, rect) => Math.max(max, rect.height), 0);
  return {
    used: tables.reduce((max, rect) => Math.max(max, rect.bottom), top) - top,
    room: card.bottom - padding.bottom - top,
    header: tallestOf(rows.header),
    tallest: tallestOf(rows.body),
  };
}

/**
 * Calls `run` once, after the page fonts have loaded. Does nothing when `fonts` is missing or the
 * fonts are loaded already. Returns whether it waits.
 *
 * @param {{ status: string, ready: Promise<unknown> } | undefined} fonts
 * @param {() => void} run
 */
export function afterFonts(fonts, run) {
  if (!fonts || fonts.status === "loaded") return false;
  void fonts.ready.then(run);
  return true;
}

/**
 * Runs `run` once `delay` ms after the last call.
 *
 * @param {() => void} run
 * @param {number} delay
 * @param {{ setTimeout: (f: () => void, ms: number) => unknown, clearTimeout: (id: unknown) => void }} timers
 */
export function debounce(run, delay, timers = globalThis) {
  let id;
  return () => {
    timers.clearTimeout(id);
    id = timers.setTimeout(run, delay);
  };
}

/**
 * Remembers the layout key of the plan as drawn. A render draws again only when the key changed
 * or the caller forces it (late fonts).
 */
export function layoutGate() {
  let drawn = null;
  return {
    /** @param {string} key @param {boolean} [force] */
    needsDraw: (key, force = false) => force || key !== drawn,
    /** @param {string} key */
    drawn: (key) => {
      drawn = key;
    },
  };
}

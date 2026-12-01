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
 * when taller rows (names on two lines) do not fit. Pass `Infinity` for no cap.
 *
 * @param {{ room: number, screen: number, matchCount: number, portrait: boolean, limit: number }} input
 * @returns {{ perColumn: number | "all", rows: number, rowHeight: number | null }}
 */
export function fullLayout({ room, screen, matchCount, portrait, limit }) {
  if (portrait) return { perColumn: "all", rows: Math.max(1, matchCount), rowHeight: null };
  const perColumn = Math.max(1, Math.min(limit, Math.floor(room / (MIN_ROW * screen)) - 1));
  const rows = Math.max(1, Math.min(perColumn, Math.ceil(matchCount / 2)));
  return {
    perColumn,
    rows,
    rowHeight: Math.min(MAX_ROW * screen, room / (rows + 1)),
  };
}

/** True when every match is on the same field: the field column carries no information then. */
export const usesOneField = (matches) => new Set(matches.map((m) => m.field)).size <= 1;

/** Matches shown before the anchor match, so that the latest results stay in view. */
const MATCHES_BEFORE_ANCHOR = 4;

/**
 * Index of the match that the plan is laid out around: the first live match, else the first match
 * that is not final, else the match count (every match is final). A match that is still open
 * before a live one is left out of the view once it lies more than a few matches before.
 *
 * @param {{ status: string }[]} matches
 */
export function anchorIndex(matches) {
  const live = matches.findIndex((m) => m.status === "live");
  if (live >= 0) return live;
  const open = matches.findIndex((m) => m.status !== "final");
  return open < 0 ? matches.length : open;
}

/**
 * Index of the first match of the window. The anchor match stays inside the window at any column
 * height: a window of `perColumn` rows holds `perColumn * 2` matches.
 *
 * @param {number} anchor Index from `anchorIndex`.
 * @param {number | "all"} perColumn
 */
export function windowStart(anchor, perColumn) {
  const before =
    perColumn === "all"
      ? MATCHES_BEFORE_ANCHOR
      : Math.min(MATCHES_BEFORE_ANCHOR, perColumn * 2 - 1);
  return Math.max(0, anchor - before);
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

/**
 * Changes whenever the full view must be laid out again: a new snapshot version, another card
 * size or window height, another field mode or orientation.
 *
 * @param {{ snapshot: { version: number, matches: { field: unknown }[] }, card: { width: number, height: number }, screen: number, portrait: boolean }} input
 */
export function layoutKey({ snapshot, card, screen, portrait }) {
  return [
    snapshot.version,
    card.width,
    card.height,
    screen,
    snapshot.matches.length,
    usesOneField(snapshot.matches) ? 1 : 0,
    portrait ? 1 : 0,
  ].join(":");
}

/**
 * The card of the full view from what the page reads of it: `rect` (its bounding box), the inner
 * size and the padding (as the style gives it, "20px"). `room` is the height left for the plan.
 *
 * @param {{ clientWidth: number, clientHeight: number, rect: { top: number, bottom: number }, paddingTop: string, paddingBottom: string }} raw
 */
export function cardBox({ clientWidth, clientHeight, rect, paddingTop, paddingBottom }) {
  const padding = {
    top: parseFloat(paddingTop),
    bottom: parseFloat(paddingBottom),
  };
  return {
    width: clientWidth,
    height: clientHeight,
    rect,
    padding,
    room: clientHeight - padding.top - padding.bottom,
  };
}

/** The matches of the two schedule columns for `perColumn` rows each ("all": the whole rest). */
export function columnMatches(matches, from, perColumn) {
  const shown =
    perColumn === "all" ? matches.slice(from) : matches.slice(from, from + perColumn * 2);
  const half = Math.ceil(shown.length / 2);
  return { left: shown.slice(0, half), right: shown.slice(half) };
}

/** Table options of the full view: short names, a hidden field column for one field, penalties below. */
export const columnOptions = (matches) => ({
  short: true,
  hideField: usesOneField(matches),
  penaltyBelow: true,
});

/**
 * Lays the full plan out. Draws once at the row height the card allows, below `limit` rows per
 * column. If the tables then overflow (names on two lines make rows taller), the rows that fit are
 * estimated from the measured height and the plan is drawn again, until it fits. Returns the rows
 * per column of the last draw.
 *
 * `measure({ limit, matchCount })` gives the row maths, `draw(from, layout)` replaces the tables,
 * and `used()` returns `{ used, room, header, tallest }` in pixels for what was drawn.
 *
 * @param {{
 *   matchCount: number,
 *   anchor: number,
 *   limit: number,
 *   measure: (input: { limit: number, matchCount: number }) => ReturnType<typeof fullLayout>,
 *   draw: (from: number, layout: ReturnType<typeof fullLayout>) => void,
 *   used: () => { used: number, room: number, header: number, tallest: number },
 * }} input
 * @returns {number | "all"}
 */
export function settleFull({ matchCount, anchor, limit, measure, draw, used }) {
  const remaining = matchCount - windowStart(anchor, "all");
  let cap = limit;
  for (;;) {
    const layout = measure({ limit: cap, matchCount: remaining });
    draw(windowStart(anchor, layout.perColumn), layout);
    if (layout.perColumn === "all" || layout.perColumn <= 1) return layout.perColumn;
    const pass = used();
    if (pass.used <= pass.room + 1) return layout.perColumn;
    cap = Math.min(layout.perColumn - 1, rowsThatFit({ rows: layout.rows, ...pass }));
  }
}

/**
 * What the drawn tables use of the card, in pixels: `used` from the top of the card content to the
 * lowest table edge, `room` the height of the card content, `header` the height of the header row
 * and `tallest` the height of the tallest body row. The plan fits when `used <= room`.
 *
 * `room` is measured on the border box of the card, the row maths on its inner box: the
 * difference is the border width, which the one pixel of slack in `settleFull` covers.
 *
 * @param {{ bottom: number }[]} tables Rects of the drawn tables.
 * @param {{ top: number, bottom: number }} card Rect of the card.
 * @param {{ top: number, bottom: number }} padding Padding of the card.
 * @param {{ header: { height: number }[], body: { height: number }[] }} rows Rects of the rows.
 */
export function tableUse(tables, card, padding, rows) {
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
 * fonts are loaded already.
 *
 * @param {{ status: string, ready: Promise<unknown> } | undefined} fonts
 * @param {() => void} run
 */
export function afterFonts(fonts, run) {
  if (!fonts || fonts.status === "loaded") return;
  void fonts.ready.then(run);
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
 * Remembers the layout key and the rows per column of the plan as drawn. A render draws again only
 * when the key changed or the caller forces it (late fonts). A forced render starts from the rows
 * of the last draw, any other from no cap.
 */
export function layoutGate() {
  let drawnKey = null;
  let drawnLimit = Infinity;
  return {
    /** @param {string} key @param {boolean} force */
    needsDraw: (key, force) => force || key !== drawnKey,
    /** @param {boolean} force */
    startLimit: (force) => (force ? drawnLimit : Infinity),
    /** @param {string} key @param {number | "all"} perColumn */
    drawn: (key, perColumn) => {
      drawnKey = key;
      drawnLimit = perColumn === "all" ? Infinity : perColumn;
    },
  };
}

/**
 * Lays the full plan out for the current snapshot, unless nothing about the layout changed since
 * the last draw. `page` is the DOM side: `readCard()` (see `cardBox`), `screen()` (window height),
 * `portrait()`, `draw(from, layout)` (replaces the tables) and `readRows()` (the rects of the
 * drawn `tables`, `header` rows and `body` rows).
 *
 * @param {{
 *   gate: ReturnType<typeof layoutGate>,
 *   snapshot: { version: number, matches: { status: string, field: unknown }[] },
 *   force: boolean,
 *   page: {
 *     readCard: () => Parameters<typeof cardBox>[0],
 *     screen: () => number,
 *     portrait: () => boolean,
 *     draw: (from: number, layout: ReturnType<typeof fullLayout>) => void,
 *     readRows: () => { tables: { bottom: number }[], header: { height: number }[], body: { height: number }[] },
 *   },
 * }} input
 */
export function layoutFull({ gate, snapshot, force, page }) {
  const key = () =>
    layoutKey({
      snapshot,
      card: cardBox(page.readCard()),
      screen: page.screen(),
      portrait: page.portrait(),
    });
  if (!gate.needsDraw(key(), force)) return;
  const perColumn = settleFull({
    matchCount: snapshot.matches.length,
    anchor: anchorIndex(snapshot.matches),
    limit: gate.startLimit(force),
    measure: ({ limit, matchCount }) =>
      fullLayout({
        room: cardBox(page.readCard()).room,
        screen: page.screen(),
        matchCount,
        portrait: page.portrait(),
        limit,
      }),
    draw: page.draw,
    used: () => {
      const card = cardBox(page.readCard());
      const rows = page.readRows();
      return tableUse(rows.tables, card.rect, card.padding, rows);
    },
  });
  gate.drawn(key(), perColumn);
}

/**
 * Lays the full view out again after a resize (debounced) and once after late fonts.
 *
 * @param {{
 *   target: { addEventListener: (type: string, listener: () => void) => void },
 *   fonts: Parameters<typeof afterFonts>[0],
 *   render: (force?: boolean) => void,
 *   delay: number,
 *   timers?: Parameters<typeof debounce>[2],
 * }} input
 */
export function listenFull({ target, fonts, render, delay, timers }) {
  target.addEventListener("resize", debounce(render, delay, timers));
  afterFonts(fonts, () => render(true));
}

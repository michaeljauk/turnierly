// Row maths of the full TV view. Pure, so that a test can run it without a page.

import { hasSeveralFields } from "./fields.js";

/** Smallest row height of the full view, the header row included, as a share of the screen height. */
export const MIN_ROW = 0.049;
/** Largest row height, so that a short plan does not become a few giant rows. */
export const MAX_ROW = 0.12;
/** Columns of the plan on a landscape screen. */
const COLUMNS = 2;

/**
 * The room for the schedule in the full view.
 *
 * `room` and `screen` are in pixels. A portrait window (a phone) is not height-bound: the page
 * scrolls, so every match from the anchor on is shown and the rows keep their natural height
 * (`perColumn` is "all"; `windowStart` starts a few matches before the anchor).
 * Otherwise `perColumn` is how many rows fit per column at the smallest row height, and
 * `rowHeight` lets `rows` rows (header included) fill the card.
 *
 * `limit` caps the rows per column below what the smallest row height allows: the caller lowers it
 * when taller rows (names on two lines) do not fit. Pass `Infinity` for no cap.
 *
 * `columns` is how many columns share the matches: 2 on a landscape screen, 1 on a portrait TV.
 *
 * @param {{ room: number, screen: number, matchCount: number, portrait: boolean, limit: number, columns?: number }} input
 * @returns {{ perColumn: number | "all", rows: number, rowHeight: number | null }}
 */
export function fullLayout({ room, screen, matchCount, portrait, limit, columns = COLUMNS }) {
  if (portrait) return { perColumn: "all", rows: Math.max(1, matchCount), rowHeight: null };
  const perColumn = Math.max(1, Math.min(limit, Math.floor(room / (MIN_ROW * screen)) - 1));
  const rows = Math.max(1, Math.min(perColumn, Math.ceil(matchCount / columns)));
  return {
    perColumn,
    rows,
    rowHeight: Math.min(MAX_ROW * screen, room / (rows + 1)),
  };
}

/** Matches shown before the first anchor match, so that the latest results stay in view. */
const MATCHES_BEFORE_ANCHOR = 4;
/** Matches shown after the last anchor match, so that the viewer sees what is played next. */
const MATCHES_AFTER_ANCHOR = 4;

/**
 * The matches that the plan is laid out around, as indexes: `first` and `last` are the first and
 * the last live match (two fields can have two live matches). Without a live match both are the
 * first match that is not final, else the match count (every match is final). A match that is
 * still open or live before the window is left out of the view; `earlierOpen` names it.
 *
 * @param {{ status: string }[]} matches
 * @returns {{ first: number, last: number }}
 */
export function anchorSpan(matches) {
  const first = matches.findIndex((m) => m.status === "live");
  if (first >= 0) {
    const last = matches.reduce((at, m, i) => (m.status === "live" ? i : at), first);
    return { first, last };
  }
  const open = matches.findIndex((m) => m.status !== "final");
  const anchor = open < 0 ? matches.length : open;
  return { first: anchor, last: anchor };
}

/**
 * Index of the first match of the window. A window of `perColumn` rows holds `perColumn * columns`
 * matches (`columns` is 2 by default). What it shows, in this order of priority: the last (newest) anchor match; the first
 * anchor match, if the window holds it together with the matches after the newest one (in a window
 * of at most four rows it holds both and the matches after are fewer); up to four matches after
 * the newest one (fewer at the end of the plan); up to four matches before the first one.
 * An anchor match that drops out is named by `earlierOpen`.
 *
 * A portrait window (`perColumn` "all") is not height-bound: the page scrolls and shows every
 * match from the start on, so the start only keeps a few matches before the first anchor.
 *
 * @param {{ span: { first: number, last: number }, perColumn: number | "all", matchCount: number, columns?: number }} input
 *   `span` is from `anchorSpan`.
 */
export function windowStart({ span: { first, last }, perColumn, matchCount, columns = COLUMNS }) {
  const before = first - MATCHES_BEFORE_ANCHOR;
  if (perColumn === "all") return Math.max(0, before);
  const size = perColumn * columns;
  const after = Math.max(0, Math.min(MATCHES_AFTER_ANCHOR, size - 1, matchCount - 1 - last));
  const start = Math.max(0, before, last + after - size + 1);
  const holdsBoth =
    size <= MATCHES_AFTER_ANCHOR ? last - first < size : last - first + 1 + after <= size;
  return holdsBoth ? Math.min(start, first) : start;
}

/** Most match numbers that the hint on unfinished matches before the window names. */
const HINT_NUMBERS = 3;

/**
 * The matches before the window that starts at `from` and are not final (open or live): up to
 * three of them by number, live ones first, and how many more there are. Null when there is none.
 *
 * @param {{ status: string, number: number }[]} matches
 * @param {number} from
 * @returns {{ numbers: { number: number, live: boolean }[], more: number } | null}
 */
export function earlierOpen(matches, from) {
  const unfinished = matches.slice(0, from).filter((m) => m.status !== "final");
  if (unfinished.length === 0) return null;
  const isLive = (m) => m.status === "live";
  const named = [...unfinished.filter(isLive), ...unfinished.filter((m) => !isLive(m))].slice(
    0,
    HINT_NUMBERS,
  );
  return {
    numbers: unfinished
      .filter((m) => named.includes(m))
      .map((m) => ({ number: m.number, live: isLive(m) })),
    more: unfinished.length - named.length,
  };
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
    // An expected time changes the text of its row, without a new version (forecast.js).
    snapshot.matches.map((m) => m.expectedAt ?? "").join(","),
    card.width,
    card.height,
    screen,
    snapshot.matches.length,
    hasSeveralFields(snapshot.matches) ? 0 : 1,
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

/**
 * The matches of the schedule columns for `perColumn` rows each ("all": the whole rest). With one
 * column all of them are on the left.
 */
export function columnMatches(matches, from, perColumn, columns = COLUMNS) {
  const shown =
    perColumn === "all" ? matches.slice(from) : matches.slice(from, from + perColumn * columns);
  const half = columns === 1 ? shown.length : Math.ceil(shown.length / 2);
  return { left: shown.slice(0, half), right: shown.slice(half) };
}

/** Digits of the highest match number: the number column needs room for that many. */
export const numberDigits = (matches) =>
  String(Math.max(1, ...matches.map((m) => m.number))).length;

/** Table options of the full view: short names, a hidden field column for one field, penalties below. */
export const columnOptions = (matches) => ({
  short: true,
  hideField: !hasSeveralFields(matches),
  penaltyBelow: true,
  numberDigits: numberDigits(matches),
});

/**
 * Lays the full plan out. Draws once at the row height the card allows. If the tables then
 * overflow, it draws again until they fit: when a line above the tables (the hint on earlier open
 * matches) took room, the rows share the card height less that line; when rows are taller than
 * planned (names on two lines), the rows that fit are estimated from the measured height.
 *
 * `measure({ limit, matchCount, lead })` gives the row maths for at most `limit` rows per column
 * in the card less `lead` pixels, `draw(from, layout)` replaces the tables, and `used()` returns
 * `{ used, room, lead, header, tallest }` in pixels for what was drawn.
 *
 * @param {{
 *   matchCount: number,
 *   span: ReturnType<typeof anchorSpan>,
 *   measure: (input: { limit: number, matchCount: number, lead: number }) => ReturnType<typeof fullLayout>,
 *   draw: (from: number, layout: ReturnType<typeof fullLayout>) => void,
 *   used: () => ReturnType<typeof tableUse>,
 *   columns?: number,
 * }} input
 */
export function settleFull({ matchCount, span, measure, draw, used, columns = COLUMNS }) {
  const remaining = matchCount - windowStart({ span, perColumn: "all", matchCount });
  let cap = Infinity;
  let lead = 0;
  for (;;) {
    const layout = measure({ limit: cap, matchCount: remaining, lead });
    draw(windowStart({ span, perColumn: layout.perColumn, matchCount, columns }), layout);
    if (layout.perColumn === "all" || layout.perColumn <= 1) return;
    const pass = used();
    if (pass.used <= pass.room + 1) return;
    if (pass.lead > lead + 1) {
      lead = pass.lead;
      continue;
    }
    cap = Math.min(
      layout.perColumn - 1,
      rowsThatFit({
        rows: layout.rows,
        room: pass.room - pass.lead,
        header: pass.header,
        tallest: pass.tallest,
      }),
    );
  }
}

/**
 * What the drawn tables use of the card, in pixels: `used` from the top of the card content to the
 * lowest table edge, `room` the height of the card content, `lead` the height above the highest
 * table (0 without a line above the tables), `header` the height of the header row and `tallest`
 * the height of the tallest body row. The plan fits when `used <= room`.
 *
 * `room` is measured on the border box of the card, the row maths on its inner box: the
 * difference is the border width, which the one pixel of slack in `settleFull` covers.
 *
 * @param {{ top: number, bottom: number }[]} tables Rects of the drawn tables.
 * @param {{ top: number, bottom: number }} card Rect of the card.
 * @param {{ top: number, bottom: number }} padding Padding of the card.
 * @param {{ header: { height: number }[], body: { height: number }[] }} rows Rects of the rows.
 */
export function tableUse(tables, card, padding, rows) {
  const top = card.top + padding.top;
  const tallestOf = (rects) => rects.reduce((max, rect) => Math.max(max, rect.height), 0);
  const highest = tables.reduce((min, rect) => Math.min(min, rect.top), Infinity);
  return {
    used: tables.reduce((max, rect) => Math.max(max, rect.bottom), top) - top,
    room: card.bottom - padding.bottom - top,
    lead: tables.length > 0 ? highest - top : 0,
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
 */
export function debounce(run, delay) {
  let id;
  return () => {
    clearTimeout(id);
    id = setTimeout(run, delay);
  };
}

/**
 * Remembers the layout key of the plan as drawn. A render draws again only when the key changed or
 * the caller forces it (late fonts). Every draw starts from the estimate, so rows that got shorter
 * after late fonts give more rows again; that costs at most one more pass.
 */
export function layoutGate() {
  let drawnKey = null;
  return {
    /** @param {string} key @param {boolean} force */
    needsDraw: (key, force) => force || key !== drawnKey,
    /** @param {string} key */
    drawn: (key) => {
      drawnKey = key;
    },
  };
}

/**
 * Lays the full plan out for the current snapshot, unless nothing about the layout changed since
 * the last draw. `page` is the DOM side: `readCard()` (see `cardBox`), `screen()` (window height),
 * `portrait()`, `columns()` (2 when missing), `draw(from, layout)` (replaces the tables) and
 * `readRows()` (the rects of the drawn `tables`, `header` rows and `body` rows).
 *
 * @param {{
 *   gate: ReturnType<typeof layoutGate>,
 *   snapshot: { version: number, matches: { status: string, field: unknown }[] },
 *   force: boolean,
 *   page: {
 *     readCard: () => Parameters<typeof cardBox>[0],
 *     screen: () => number,
 *     portrait: () => boolean,
 *     columns?: () => number,
 *     draw: (from: number, layout: ReturnType<typeof fullLayout>) => void,
 *     readRows: () => { tables: { top: number, bottom: number }[], header: { height: number }[], body: { height: number }[] },
 *   },
 * }} input
 */
export function layoutFull({ gate, snapshot, force, page }) {
  const columns = page.columns?.() ?? COLUMNS;
  const key = () =>
    layoutKey({
      snapshot,
      card: cardBox(page.readCard()),
      screen: page.screen(),
      portrait: page.portrait(),
    }) + `:${columns}`;
  if (!gate.needsDraw(key(), force)) return;
  settleFull({
    matchCount: snapshot.matches.length,
    span: anchorSpan(snapshot.matches),
    measure: ({ limit, matchCount, lead }) =>
      fullLayout({
        room: cardBox(page.readCard()).room - lead,
        screen: page.screen(),
        matchCount,
        portrait: page.portrait(),
        limit,
        columns,
      }),
    draw: page.draw,
    columns,
    used: () => {
      const card = cardBox(page.readCard());
      const rows = page.readRows();
      return tableUse(rows.tables, card.rect, card.padding, rows);
    },
  });
  gate.drawn(key());
}

/**
 * Lays the full view out again after a resize (debounced) and once after late fonts.
 *
 * @param {{
 *   target: { addEventListener: (type: string, listener: () => void) => void },
 *   fonts: Parameters<typeof afterFonts>[0],
 *   render: (force?: boolean) => void,
 *   delay: number,
 * }} input
 */
export function listenFull({ target, fonts, render, delay }) {
  target.addEventListener("resize", debounce(render, delay));
  afterFonts(fonts, () => render(true));
}

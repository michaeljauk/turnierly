// Panels of the hall view. A TV that cannot show tables, live matches and plan at a readable size
// at once rotates between panels. These decisions are pure; tv.js does the DOM.

/** How long a panel stays on screen before the next one shows. */
export const PANEL_MS = 12_000;

/**
 * @typedef {{ kind: "now" | "tables" | "plan", page: number }} Panel
 * "now" shows live and next matches per field, "tables" a page of group tables, "plan" the plan.
 */

/**
 * What runs and what comes next on each field, in field order. A field with neither is left out.
 * If a helper started a match before ending the one before it, the lane shows the match that
 * comes last in the plan (the newest one) and the ticker names the others (`tickerMatches`).
 *
 * @template {{ field: number, status: string }} M
 * @param {M[]} matches In plan order.
 * @returns {{ field: number, live: M | null, next: M | null }[]}
 */
export function fieldLanes(matches) {
  const fields = [...new Set(matches.map((m) => m.field))].sort((a, b) => a - b);
  return fields
    .map((field) => {
      const own = matches.filter((m) => m.field === field);
      return {
        field,
        live: own.findLast((m) => m.status === "live") ?? null,
        next: own.find((m) => m.status === "scheduled") ?? null,
      };
    })
    .filter((lane) => lane.live !== null || lane.next !== null);
}

/**
 * Splits `items` into `pages` runs in order, the first runs one longer where it does not divide.
 *
 * @template T
 * @param {T[]} items
 * @param {number} pages
 * @returns {T[][]}
 */
export function splitPages(items, pages) {
  const size = Math.floor(items.length / pages);
  const longer = items.length % pages;
  let from = 0;
  return Array.from({ length: pages }, (_, page) => {
    const to = from + size + (page < longer ? 1 : 0);
    const run = items.slice(from, to);
    from = to;
    return run;
  });
}

/**
 * The panels in the order they show: the pages of live and next matches, the table pages (when
 * the ranking is shown), the plan.
 *
 * @param {{ nowPages: number, tablePages: number }} input `tablePages` is 0 when the ranking is
 *   hidden or has no group yet.
 * @returns {Panel[]}
 */
export function panelSequence({ nowPages, tablePages }) {
  const pages = (kind, count) => Array.from({ length: count }, (_, page) => ({ kind, page }));
  return [...pages("now", nowPages), ...pages("tables", tablePages), { kind: "plan", page: 0 }];
}

/**
 * The live matches that no lane on screen shows, in field order: the lane of another page, or
 * an older live match on a field that has a newer one. The ticker names them, so that every
 * running score stays on screen.
 *
 * @template {{ id: string, field: number, number: number, status: string }} M
 * @param {M[]} matches
 * @param {M[]} shown The live matches in the lanes on screen.
 * @returns {M[]}
 */
export function tickerMatches(matches, shown) {
  const shownIds = new Set(shown.map((m) => m.id));
  return matches
    .filter((m) => m.status === "live" && !shownIds.has(m.id))
    .sort((a, b) => a.field - b.field || a.number - b.number);
}

/** With this many live matches, the ticker of a portrait TV may use two lines. */
export const TICKER_WRAP_FROM = 3;

/**
 * How many ticker items sit on one line when the ticker wraps, or 0 when it stays on one line.
 * The ticker can hold every live match, and a portrait TV is too narrow for that many on one
 * line, so they share two lines. The style sheet wraps only on a portrait TV.
 *
 * @param {number} liveCount Live matches in the tournament.
 */
export const tickerColumns = (liveCount) =>
  liveCount >= TICKER_WRAP_FROM ? Math.ceil(liveCount / 2) : 0;

/**
 * The page of `runs` that holds the lane of `field`, or 0.
 *
 * @param {{ field: number }[][]} runs
 * @param {number} field
 */
export function pageOfField(runs, field) {
  return Math.max(
    0,
    runs.findIndex((run) => run.some((lane) => lane.field === field)),
  );
}

/**
 * A key that changes when something the hall view draws changes: matches, groups, teams, name.
 * Layout work (measuring panels) is skipped while the key stays the same.
 *
 * @param {{ matches: object[], groups: object[], teams: object[], tournament: { name: string } }} snapshot
 */
export const layoutKey = (snapshot) =>
  JSON.stringify([snapshot.matches, snapshot.groups, snapshot.teams, snapshot.tournament.name]);

/**
 * Ids of the matches that have a different score in `after` than in `before`: a goal, or a
 * correction. A match that gets its first score (it just started) is not one.
 *
 * @param {{ id: string, score: { home: number, away: number } | null }[]} before
 * @param {{ id: string, score: { home: number, away: number } | null }[]} after
 */
export function changedScores(before, after) {
  const scores = new Map(before.map((m) => [m.id, m.score]));
  return after
    .filter((m) => {
      const was = scores.get(m.id);
      return was && m.score && (was.home !== m.score.home || was.away !== m.score.away);
    })
    .map((m) => m.id);
}

const sameKey = (a, b) => a.kind === b.kind && a.page === b.page;

/**
 * Rotates through panels: `show(panel, { fresh })` runs for the first panel at once and for the
 * next one every `PANEL_MS`. `fresh` is true when a panel comes on screen, false when the panel on
 * screen is shown again with new content. A goal puts the lanes of its match on screen and keeps
 * them for a full cycle from then on, so nobody misses the score.
 *
 * @param {{ show: (panel: Panel, state: { fresh: boolean, index: number, count: number }) => void }} input
 */
export function createRotation({ show }) {
  /** @type {Panel[]} */
  let panels = [];
  let index = 0;
  let timer = 0;

  /** Puts the panel at `index` on screen and starts its cycle. */
  const present = () => {
    clearTimeout(timer);
    show(panels[index], { fresh: true, index, count: panels.length });
    if (panels.length > 1) timer = setTimeout(advance, PANEL_MS);
  };
  function advance() {
    index = (index + 1) % panels.length;
    present();
  }

  return {
    /** Takes the panels. The panel on screen stays when the new list has it. */
    set(next) {
      const current = panels[index];
      const kept = current ? next.findIndex((panel) => sameKey(panel, current)) : -1;
      panels = next;
      index = Math.max(kept, 0);
      if (kept < 0) present();
      else show(panels[index], { fresh: false, index, count: panels.length });
    },
    /** A goal fell: shows `panel` (the lanes of that match) and holds it for one cycle. */
    goal(panel) {
      const at = panels.findIndex((candidate) => sameKey(candidate, panel));
      if (at < 0) return;
      index = at;
      present();
    },
    stop() {
      clearTimeout(timer);
      panels = [];
      index = 0;
    },
  };
}

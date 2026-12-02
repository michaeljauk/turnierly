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
 *
 * @param {{ field: number, status: string }[]} matches In plan order.
 */
export function fieldLanes(matches) {
  const fields = [...new Set(matches.map((m) => m.field))].sort((a, b) => a - b);
  return fields
    .map((field) => {
      const own = matches.filter((m) => m.field === field);
      return {
        field,
        live: own.filter((m) => m.status === "live"),
        next: own.find((m) => m.status === "scheduled") ?? null,
      };
    })
    .filter((lane) => lane.live.length > 0 || lane.next !== null);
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
 * The panels in the order they show: live and next matches, the table pages (when the ranking is
 * shown), the plan.
 *
 * @param {{ tablePages: number }} input `tablePages` is 0 when the ranking is hidden.
 * @returns {Panel[]}
 */
export function panelSequence({ tablePages }) {
  return [
    { kind: "now", page: 0 },
    ...Array.from({ length: tablePages }, (_, page) => ({
      kind: /** @type {const} */ ("tables"),
      page,
    })),
    { kind: "plan", page: 0 },
  ];
}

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
 * next one every `ms`. `fresh` is true when a panel comes on screen, false when the panel on
 * screen is shown again with new content. A goal puts the "now" panel on screen and keeps it for a
 * full cycle from then on, so nobody misses the score.
 *
 * @param {{ show: (panel: Panel, state: { fresh: boolean, index: number, count: number }) => void, ms?: number }} input
 */
export function createRotation({ show, ms = PANEL_MS }) {
  /** @type {Panel[]} */
  let panels = [];
  let index = 0;
  let timer = 0;

  /** Puts the panel at `index` on screen and starts its cycle. */
  const present = () => {
    clearTimeout(timer);
    show(panels[index], { fresh: true, index, count: panels.length });
    if (panels.length > 1) timer = setTimeout(advance, ms);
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
    /** A goal fell: shows the "now" panel and holds it for one cycle. */
    goal() {
      const now = panels.findIndex((panel) => panel.kind === "now");
      if (now < 0) return;
      index = now;
      present();
    },
    stop() {
      clearTimeout(timer);
      panels = [];
      index = 0;
    },
  };
}

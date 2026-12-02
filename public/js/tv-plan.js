// The plan of the TV view as two columns of rows that fill the card. The row maths is in
// tv-layout.js; this module reads the page and draws the tables.

import { fill, fmt, h, slot, t } from "./core.js";
import { columnMatches, columnOptions, earlierOpen, layoutFull, layoutGate } from "./tv-layout.js";
import { scheduleTable } from "./views.js";

/** What the page reads of the card of the full view. */
function readCard() {
  const card = document.querySelector(".tv-plan");
  const style = getComputedStyle(card);
  return {
    clientWidth: card.clientWidth,
    clientHeight: card.clientHeight,
    rect: card.getBoundingClientRect(),
    paddingTop: style.paddingTop,
    paddingBottom: style.paddingBottom,
  };
}

/** The rects of the drawn tables and rows of the full view. */
function readRows() {
  const columns = document.querySelector(".tv-columns");
  const rects = (selector) =>
    [...columns.querySelectorAll(selector)].map((node) => node.getBoundingClientRect());
  return {
    tables: rects("table"),
    header: rects("thead tr"),
    body: rects("tbody tr"),
  };
}

/** "Noch offen: Spiele 3 (läuft), 5, 7 +2" for the unfinished matches before the window. */
function openText({ numbers, more }) {
  const template = numbers.length === 1 ? t.plan.openEarlier : t.plan.openEarlierMany;
  const named = numbers.map(({ number, live }) =>
    live ? `${number} (${t.plan.openEarlierLive})` : String(number),
  );
  return fmt(template, { numbers: `${named.join(", ")}${more > 0 ? ` +${more}` : ""}` });
}

/**
 * Replaces the schedule with the columns that start at match `from`, below a line that names the
 * open matches before them.
 */
function drawColumns({ snapshot, from, layout, columns }) {
  const { perColumn, rows, rowHeight } = layout;
  const { left, right } = columnMatches(snapshot.matches, from, perColumn, columns);
  const options = columnOptions(snapshot.matches);
  const grid = h(
    "div",
    { class: "tv-columns" },
    scheduleTable({ ...snapshot, matches: left }, {}, options),
    right.length > 0 ? scheduleTable({ ...snapshot, matches: right }, {}, options) : null,
  );
  grid.style.setProperty("--tv-columns", String(columns));
  if (rowHeight !== null) {
    grid.style.setProperty("--tv-rows", String(rows));
    grid.style.setProperty("--tv-row", `${Math.floor(rowHeight)}px`);
  }
  const open = earlierOpen(snapshot.matches, from);
  fill(
    slot("schedule"),
    open ? h("p", { class: "tv-open-hint", text: openText(open) }) : null,
    grid,
  );
}

/**
 * The plan of the TV view. `screen()` is the height that the row heights scale with, `portrait()`
 * tells a window that scrolls (every match, natural rows), `columns()` is the number of columns
 * (2 when missing).
 *
 * @param {{ screen: () => number, portrait: () => boolean, columns?: () => number }} view
 */
export function createPlan(view) {
  const gate = layoutGate();
  return {
    /** Lays the plan of `snapshot` out, unless nothing changed since the last draw. */
    render(snapshot, force) {
      layoutFull({
        gate,
        snapshot,
        force,
        page: {
          readCard,
          readRows,
          screen: view.screen,
          portrait: view.portrait,
          columns: view.columns,
          draw: (from, layout) =>
            drawColumns({ snapshot, from, layout, columns: view.columns?.() ?? 2 }),
        },
      });
    },
  };
}

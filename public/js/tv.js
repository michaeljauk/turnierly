// The TV view: 16:9, readable from a distance. Split view (tables left, live and next matches
// right) or the full plan with ?ansicht=voll. Runs for hours: one socket, reconnect, polling
// fallback, and a screen wake lock where the browser has one.

import { dateText, fill, fmt, h, readData, showConnection, slot, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import { connectLive } from "./live.js";
import {
  columnMatches,
  columnOptions,
  earlierOpen,
  layoutFull,
  layoutGate,
  listenFull,
} from "./tv-layout.js";
import { groupTables, matchList, pick, renderHeader, scheduleTable } from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const full = document.body.classList.contains("tv-full");
const portrait = window.matchMedia("(aspect-ratio < 1)");
/** How long a resize must rest before the full view lays out again. */
const RESIZE_DELAY_MS = 150;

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
 * Replaces the schedule with the two columns that start at match `from`, below a line that names
 * the open matches before them.
 */
function drawColumns(from, layout) {
  const { perColumn, rows, rowHeight } = layout;
  const { left, right } = columnMatches(snapshot.matches, from, perColumn);
  const options = columnOptions(snapshot.matches);
  const columns = h(
    "div",
    { class: "tv-columns" },
    scheduleTable({ ...snapshot, matches: left }, {}, options),
    right.length > 0 ? scheduleTable({ ...snapshot, matches: right }, {}, options) : null,
  );
  if (rowHeight !== null) {
    columns.style.setProperty("--tv-rows", String(rows));
    columns.style.setProperty("--tv-row", `${Math.floor(rowHeight)}px`);
  }
  const open = earlierOpen(snapshot.matches, from);
  fill(
    slot("schedule"),
    open ? h("p", { class: "tv-open-hint", text: openText(open) }) : null,
    columns,
  );
}

const gate = layoutGate();
const page = {
  readCard,
  readRows,
  screen: () => window.innerHeight,
  portrait: () => portrait.matches,
  draw: drawColumns,
};

function render(force) {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  if (full) {
    layoutFull({ gate, snapshot, force, page });
    return;
  }
  const tables = slot("tables");
  if (tables) {
    // Only the groups that are in play: the latest stage that has teams in its tables.
    fill(tables, groupTables(snapshot, { compact: true, short: true, hints: true }));
    tables.dataset.count = String(tables.querySelectorAll(".group-table").length);
  }
  const schedule = slot("schedule");
  if (schedule) fill(schedule, scheduleTable(snapshot, {}, { short: true }));
  fill(
    slot("live"),
    matchList(snapshot, pick(snapshot, snapshot.live), emptyText(snapshot, "noLive", t.plan), {
      short: true,
    }),
  );
  fill(
    slot("next"),
    matchList(
      snapshot,
      pick(snapshot, snapshot.next).slice(0, 3),
      emptyText(snapshot, "noNext", t.plan),
      { short: true },
    ),
  );
  fill(
    slot("recent"),
    matchList(
      snapshot,
      pick(snapshot, snapshot.recent).slice(0, 2),
      emptyText(snapshot, "noResults", t.plan),
      {
        short: true,
      },
    ),
  );
}

let wakeLock = null;
async function keepAwake() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch {
    // Not allowed here (e.g. no user gesture on some browsers). The TV setting has to do it.
  }
}
document.addEventListener("visibilitychange", () => {
  if (!wakeLock) void keepAwake();
});

render();
void keepAwake();
if (full) {
  // A TV browser that goes fullscreen after the load changes the card height, and fonts that
  // arrive late change the row heights: lay out again.
  listenFull({
    target: window,
    fonts: document.fonts,
    render,
    delay: RESIZE_DELAY_MS,
  });
}
connectLive({
  wsPath: `/api/v1/tournaments/${slug}/ws`,
  pollPath: `/api/v1/tournaments/${slug}`,
  goneState: "notPublic",
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    render();
  },
  onStatus: (state) => showConnection(state, snapshot),
});

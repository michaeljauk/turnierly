// The TV view: 16:9, readable from a distance. Split view (tables left, live and next matches
// right) or the full plan with ?ansicht=voll. Runs for hours: one socket, reconnect, polling
// fallback, and a screen wake lock where the browser has one.

import { dateText, fill, h, readData, showConnection, slot, t } from "./core.js";
import { connectLive } from "./live.js";
import { fullLayout, usesOneField } from "./tv-layout.js";
import { groupTables, matchList, pick, renderHeader, scheduleTable } from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const full = document.body.classList.contains("tv-full");
const portrait = window.matchMedia("(aspect-ratio < 1)");
/** How long a resize must rest before the full view lays out again. */
const RESIZE_DELAY_MS = 150;

/** Reads the card and asks the row maths how the plan fits. */
function measureFull(matchCount, limit) {
  const card = document.querySelector(".tv-plan");
  const style = getComputedStyle(card);
  const room = card.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  return fullLayout({
    room,
    screen: window.innerHeight,
    matchCount,
    portrait: portrait.matches,
    limit,
  });
}

/** True when both tables end inside the card. */
function fitsCard(columns) {
  const card = document.querySelector(".tv-plan").getBoundingClientRect();
  const bottom =
    card.bottom - parseFloat(getComputedStyle(document.querySelector(".tv-plan")).paddingBottom);
  return [...columns.querySelectorAll("table")].every(
    (table) => table.getBoundingClientRect().bottom <= bottom + 1,
  );
}

/** The two schedule columns for `perColumn` rows each ("all": the whole plan). */
function buildColumns(from, layout) {
  const { perColumn, rows, rowHeight } = layout;
  const shown =
    perColumn === "all"
      ? snapshot.matches.slice(from)
      : snapshot.matches.slice(from, from + perColumn * 2);
  const half = Math.ceil(shown.length / 2);
  const options = { short: true, hideField: usesOneField(snapshot.matches) };
  const columns = h(
    "div",
    { class: "tv-columns" },
    scheduleTable({ ...snapshot, matches: shown.slice(0, half) }, {}, options),
    shown.length > half
      ? scheduleTable({ ...snapshot, matches: shown.slice(half) }, {}, options)
      : null,
  );
  if (rowHeight !== null) {
    columns.style.setProperty("--tv-rows", String(rows));
    columns.style.setProperty("--tv-row", `${Math.floor(rowHeight)}px`);
  }
  return columns;
}

/**
 * The full plan: two columns, starting a few matches before the first open one. Names may take two
 * lines, so a row can be taller than planned: if the tables overflow the card, one row less per
 * column is tried until they fit.
 */
function renderFull() {
  const open = snapshot.matches.findIndex((m) => m.status !== "final");
  const from = Math.max(0, (open < 0 ? snapshot.matches.length : open) - 4);
  const remaining = snapshot.matches.length - from;
  let layout = measureFull(remaining, Infinity);
  for (;;) {
    const columns = buildColumns(from, layout);
    fill(slot("schedule"), columns);
    if (layout.perColumn === "all" || layout.perColumn <= 1 || fitsCard(columns)) return;
    layout = measureFull(remaining, layout.perColumn - 1);
  }
}

function render() {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  if (full) {
    renderFull();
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
    matchList(snapshot, pick(snapshot, snapshot.live), t.plan.noLive, { short: true }),
  );
  fill(
    slot("next"),
    matchList(snapshot, pick(snapshot, snapshot.next).slice(0, 3), t.plan.noNext, { short: true }),
  );
  fill(
    slot("recent"),
    matchList(snapshot, pick(snapshot, snapshot.recent).slice(0, 2), t.plan.noResults, {
      short: true,
    }),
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
  // A TV browser that goes fullscreen after the load changes the card height: lay out again.
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(render, RESIZE_DELAY_MS);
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

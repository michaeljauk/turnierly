// The TV view: 16:9, readable from a distance. Split view (tables left, live and next matches
// right) or the full plan with ?ansicht=voll. Runs for hours: one socket, reconnect, polling
// fallback, and a screen wake lock where the browser has one.

import { dateText, fill, h, readData, showConnection, slot, t } from "./core.js";
import { connectLive } from "./live.js";
import {
  afterFonts,
  debounce,
  fullLayout,
  layoutGate,
  layoutKey,
  settleFull,
  tableUse,
  usesOneField,
} from "./tv-layout.js";
import { groupTables, matchList, pick, renderHeader, scheduleTable } from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const full = document.body.classList.contains("tv-full");
const portrait = window.matchMedia("(aspect-ratio < 1)");
/** How long a resize must rest before the full view lays out again. */
const RESIZE_DELAY_MS = 150;

/** The card of the full view and its inner height in pixels. */
function cardBox() {
  const card = document.querySelector(".tv-plan");
  const style = getComputedStyle(card);
  return {
    card,
    padTop: parseFloat(style.paddingTop),
    padBottom: parseFloat(style.paddingBottom),
  };
}

/** Reads the card and asks the row maths how the plan fits. */
function measureFull(limit, matchCount) {
  const { card, padTop, padBottom } = cardBox();
  return fullLayout({
    room: card.clientHeight - padTop - padBottom,
    screen: window.innerHeight,
    matchCount,
    portrait: portrait.matches,
    limit,
  });
}

/** What the drawn tables use of the card. */
function measureUse(columns) {
  const { card, padTop, padBottom } = cardBox();
  return tableUse(
    [...columns.querySelectorAll("table")].map((table) => table.getBoundingClientRect()),
    card.getBoundingClientRect(),
    { top: padTop, bottom: padBottom },
    {
      header: [...columns.querySelectorAll("thead tr")].map((row) => row.getBoundingClientRect()),
      body: [...columns.querySelectorAll("tbody tr")].map((row) => row.getBoundingClientRect()),
    },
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
  const options = {
    short: true,
    hideField: usesOneField(snapshot.matches),
    penaltyBelow: true,
  };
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

/** The layout key of the plan as drawn: the snapshot version, the card size and the field mode. */
function currentKey() {
  const { card } = cardBox();
  return layoutKey({
    version: snapshot.version,
    width: card.clientWidth,
    height: card.clientHeight,
    matchCount: snapshot.matches.length,
    oneField: usesOneField(snapshot.matches),
    portrait: portrait.matches,
  });
}

const gate = layoutGate();

/**
 * The full plan: two columns, starting a few matches before the first open one. Names may take two
 * lines, so a row can be taller than planned: if the tables overflow the card, the rows that fit
 * are estimated from the measured height and the plan is drawn again. A snapshot that changes
 * nothing about the layout (same version, same card) draws nothing; `force` draws anyway.
 */
function renderFull(force = false) {
  if (!gate.needsDraw(currentKey(), force)) return;
  const open = snapshot.matches.findIndex((m) => m.status !== "final");
  let columns = null;
  settleFull({
    matchCount: snapshot.matches.length,
    openIndex: open < 0 ? snapshot.matches.length : open,
    measure: measureFull,
    draw: (from, layout) => {
      columns = buildColumns(from, layout);
      fill(slot("schedule"), columns);
    },
    used: () => measureUse(columns),
  });
  gate.drawn(currentKey());
}

function render(force = false) {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  if (full) {
    renderFull(force === true);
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
  window.addEventListener("resize", debounce(render, RESIZE_DELAY_MS));
  // Fonts that arrive late change the row heights: lay out once more when they are in.
  afterFonts(document.fonts, () => render(true));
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

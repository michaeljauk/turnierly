// The TV view: 16:9, readable from a distance. Split view (tables left, live and next matches
// right) or the full plan with ?ansicht=voll. Runs for hours: one socket, reconnect, polling
// fallback, and a screen wake lock where the browser has one.

import { dateText, fill, h, readData, showConnection, slot, t } from "./core.js";
import { connectLive } from "./live.js";
import { groupTables, matchList, pick, renderHeader, scheduleTable } from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const full = document.body.classList.contains("tv-full");
/** Smallest row height of the full view, the header row included, as a share of the screen height. */
const MIN_ROW = 0.049;
/** Largest row height, so that a short plan does not become a few giant rows. */
const MAX_ROW = 0.12;

/**
 * The room for the schedule in the full view: how many rows fit per column at the smallest row
 * height, and the row height that lets `rows` rows (header included) fill the card. Read once per
 * render.
 */
function fullLayout(matchCount) {
  const screen = window.innerHeight;
  const card = document.querySelector(".tv-plan");
  const style = getComputedStyle(card);
  const room = card.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const perColumn = Math.max(1, Math.floor(room / (MIN_ROW * screen)) - 1);
  const rows = Math.max(1, Math.min(perColumn, Math.ceil(matchCount / 2)));
  return { perColumn, rows, rowHeight: Math.min(MAX_ROW * screen, room / (rows + 1)) };
}

function render() {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  if (full) {
    // Two columns of the plan, starting a few matches before the first open one.
    const open = snapshot.matches.findIndex((m) => m.status !== "final");
    const from = Math.max(0, (open < 0 ? snapshot.matches.length : open) - 4);
    const { perColumn, rows, rowHeight } = fullLayout(snapshot.matches.length - from);
    const shown = snapshot.matches.slice(from, from + perColumn * 2);
    const half = Math.ceil(shown.length / 2);
    const columns = h(
      "div",
      { class: "tv-columns" },
      scheduleTable({ ...snapshot, matches: shown.slice(0, half) }, {}, { short: true }),
      shown.length > half
        ? scheduleTable({ ...snapshot, matches: shown.slice(half) }, {}, { short: true })
        : null,
    );
    columns.style.setProperty("--tv-rows", String(rows));
    columns.style.setProperty("--tv-row", `${Math.floor(rowHeight)}px`);
    fill(slot("schedule"), columns);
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

// The TV view: readable from the stands. The hall view (default) shows live and next matches per
// field, the group tables and the plan, and rotates between them when they do not fit at once
// (tv-hall.js). ?ansicht=voll shows the full plan only (tv-plan.js). Runs for hours: one socket,
// reconnect, polling fallback, and a screen wake lock where the browser has one.

import { dateText, readData, showConnection } from "./core.js";
import { connectLive } from "./live.js";
import { listenFull } from "./tv-layout.js";
import { createHall } from "./tv-hall.js";
import { createPlan } from "./tv-plan.js";
import { renderHeader } from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const full = document.body.classList.contains("tv-full");
/** A portrait TV is bounded like a landscape one; a narrow portrait window is a phone. */
const portraitTv = window.matchMedia("(aspect-ratio < 1) and (min-width: 700px)");
const phone = window.matchMedia("(aspect-ratio < 1) and (max-width: 699px)");
/** How long a resize must rest before the view lays out again. */
const RESIZE_DELAY_MS = 150;

const plan = createPlan({
  // A portrait TV is as wide as a landscape one is high: rows scale with the width.
  screen: () => (portraitTv.matches ? window.innerWidth : window.innerHeight),
  portrait: () => phone.matches,
  columns: () => (portraitTv.matches ? 1 : 2),
});
const hall = full ? null : createHall({ plan, scrolls: () => phone.matches });

/** Draws the view. `skipIfUnchanged`: a snapshot that repeats what is on screen costs nothing. */
function draw({ force, skipIfUnchanged }) {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  if (hall) hall.render(snapshot, { skipIfUnchanged });
  else plan.render(snapshot, force);
}

/** The window, the fonts or the first load changed what fits: measure again. */
const render = (force) => draw({ force, skipIfUnchanged: false });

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
// A TV browser that goes fullscreen after the load changes the card height, and fonts that
// arrive late change the row heights: lay out again.
listenFull({
  target: window,
  fonts: document.fonts,
  render,
  delay: RESIZE_DELAY_MS,
});
connectLive({
  wsPath: `/api/v1/tournaments/${slug}/ws`,
  pollPath: `/api/v1/tournaments/${slug}`,
  goneState: "notPublic",
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    draw({ force: false, skipIfUnchanged: true });
  },
  onStatus: (state) => showConnection(state, snapshot),
});

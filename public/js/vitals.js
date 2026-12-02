// Speed metrics of this page view, sent once to the server when the page goes to the background
// or a route change starts a new view (src/vitals.ts keeps counts per route template and day).
// Metrics: LCP, INP and CLS with the element behind them, and RDR, the time from a click on a
// link or step to the moment the page shows the data of the new route. The route is the template
// that the server put into `<meta name="turnierwand-route">`, never the address: addresses hold
// slugs and helper tokens. Nothing here changes what the page shows.

import { beaconBody, clsOf, inpOf, sampleRate, targetName } from "./vitals-core.js";

const ENDPOINT = "/api/v1/vitals";

const routeOf = () =>
  document.querySelector('meta[name="turnierwand-route"]')?.getAttribute("content") || "other";

/** The current page view. A route change without reload (nav.js) starts a new one. */
let view = newView(true);
/** Start of a route change, from `markRouteStart`, until its data shows. */
let routeStart = null;

function newView(hardLoad) {
  const route = routeOf();
  return {
    route,
    hardLoad,
    // Decided once per view (`sampleRate`): a view either sends everything or nothing.
    sampled: Math.random() < sampleRate(route),
    lcp: null,
    events: [],
    shifts: [],
    rdr: [],
    sent: false,
  };
}

function observe(type, onEntries, options = {}) {
  try {
    new PerformanceObserver((list) => onEntries(list.getEntries())).observe({
      type,
      buffered: true,
      ...options,
    });
  } catch {
    // This browser does not know the entry type: the metric stays out.
  }
}

observe("largest-contentful-paint", (entries) => {
  // LCP is a metric of a page load only: a view after a route change has none.
  if (!view.hardLoad) return;
  const last = entries.at(-1);
  if (last) view.lcp = { value: last.startTime, target: targetName(last.element) };
});
observe(
  "event",
  (entries) => {
    for (const e of entries) {
      if (!e.interactionId) continue;
      view.events.push({
        interactionId: e.interactionId,
        duration: e.duration,
        name: e.name,
        target: targetName(e.target),
      });
    }
    // Only the longest few matter for INP; keep the list small on a TV that runs for hours.
    if (view.events.length > 200) {
      view.events.sort((a, b) => b.duration - a.duration);
      view.events.length = 50;
    }
  },
  { durationThreshold: 40 },
);
observe("layout-shift", (entries) => {
  for (const e of entries) {
    view.shifts.push({
      value: e.value,
      startTime: e.startTime,
      hadRecentInput: e.hadRecentInput,
      target: targetName(e.sources?.[0]?.node),
    });
  }
});

/** Sends what this view measured. Each value is sent once. */
function flush() {
  if (!view.sampled) return;
  const samples = [];
  const route = view.route;
  if (!view.sent) {
    if (view.lcp) samples.push({ route, metric: "LCP", ...view.lcp });
    const inp = inpOf(view.events);
    if (inp) samples.push({ route, metric: "INP", ...inp });
    if (view.hardLoad) samples.push({ route, metric: "CLS", ...clsOf(view.shifts) });
    view.sent = true;
  }
  for (const r of view.rdr.splice(0))
    samples.push({ route: r.route, metric: "RDR", value: r.value });
  if (samples.length === 0) return;
  const body = beaconBody(samples);
  try {
    if (navigator.sendBeacon?.(ENDPOINT, body)) return;
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      body,
      headers: { "content-type": "text/plain;charset=UTF-8" },
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
  } catch {
    // No way to send: the values are lost, the page does not care.
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flush();
});
addEventListener("pagehide", flush);

/**
 * A route change starts: a click on a link that nav.js loads without reload, or on a step of
 * the organiser wizard. `at` is a `performance.now()` time, by default now.
 * @param {number} [at]
 */
export function markRouteStart(at) {
  routeStart = at ?? performance.now();
}

/** The new route shows its data: records RDR for the current route, once per route change. */
export function markDataReady() {
  if (routeStart === null) return;
  view.rdr.push({ route: routeOf(), value: performance.now() - routeStart });
  routeStart = null;
}

/** nav.js swapped the page: sends the old view and starts a view for the new route. */
export function beginView() {
  flush();
  view = newView(false);
}

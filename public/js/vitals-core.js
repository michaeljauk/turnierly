// Speed metrics without DOM access, so tests can import them: the attribution name of an element,
// INP from event timings, CLS from layout shifts and the beacon body. vitals.js wires them to the
// browser's performance observers. The server side is src/vitals.ts.

/** Most values in one beacon (MAX_VALUES in src/vitals.ts). */
export const MAX_VALUES = 12;

/**
 * Pages that many people open (plan, TV, print, embed, start page) send for one view in ten, to
 * keep the D1 writes small (src/vitals.ts); organiser, helper and sign-in pages, which few
 * people open and where speed matters most, send for every view.
 */
const SAMPLED = new Set([
  "/",
  "/t/:slug",
  "/t/:slug/tv",
  "/t/:slug/print",
  "/t/:slug/embed",
  "other",
]);
export const PUBLIC_SAMPLE_RATE = 0.1;

/**
 * The share of views of a route template that send a beacon.
 * @param {string} route
 * @returns {number}
 */
export const sampleRate = (route) => (SAMPLED.has(route) ? PUBLIC_SAMPLE_RATE : 1);

const NAME = /[^A-Za-z0-9_-]/g;
const part = (value, max = 40) =>
  String(value ?? "")
    .replace(NAME, "")
    .slice(0, max);

/**
 * Short name of an element for attribution: tag, id, `data-slot` and the first class, e.g.
 * `button.plus` or `section#main[slot=step]`. An element without id, slot and class gets its
 * parent's name in front (`li > a`). Text of the page never goes in: no person's input leaves the
 * browser.
 * @param {{ tagName?: string, id?: string, className?: unknown,
 *   getAttribute?: (name: string) => string | null, parentElement?: unknown } | null | undefined} el
 * @param {number} [depth]
 * @returns {string}
 */
export function targetName(el, depth = 0) {
  if (!el || typeof el.tagName !== "string") return "";
  const tag = part(el.tagName.toLowerCase(), 12);
  const id = el.id ? `#${part(el.id)}` : "";
  const slotName = el.getAttribute?.("data-slot");
  const slot = slotName ? `[slot=${part(slotName)}]` : "";
  const firstClass =
    typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : undefined;
  const cls = firstClass ? `.${part(firstClass)}` : "";
  const own = `${tag}${id}${cls}${slot}`;
  if (id || slot || cls || depth >= 1 || !el.parentElement) return own;
  const parent = targetName(/** @type {any} */ (el.parentElement), depth + 1);
  return parent ? `${parent} > ${own}` : own;
}

/**
 * Interaction to Next Paint from event timing entries: the longest interaction, leaving out one
 * of the longest for every 50 interactions (as the browser metric does). Null without any.
 * @param {{ interactionId: number, duration: number, target?: string, name?: string }[]} entries
 * @returns {{ value: number, target: string } | null}
 */
export function inpOf(entries) {
  /** @type {Map<number, { value: number, target: string }>} */
  const byInteraction = new Map();
  for (const e of entries) {
    if (!e.interactionId) continue;
    const known = byInteraction.get(e.interactionId);
    if (!known || e.duration > known.value) {
      byInteraction.set(e.interactionId, {
        value: e.duration,
        target: [e.name, e.target].filter(Boolean).join(" "),
      });
    }
  }
  const sorted = [...byInteraction.values()].sort((a, b) => b.value - a.value);
  if (sorted.length === 0) return null;
  return sorted[Math.min(Math.floor(sorted.length / 50), sorted.length - 1)] ?? null;
}

/**
 * Cumulative Layout Shift: the largest session window of shifts that no input caused. A window
 * ends after a gap of 1 s or at 5 s length.
 * @param {{ value: number, startTime: number, hadRecentInput?: boolean, target?: string }[]} shifts
 * @returns {{ value: number, target: string }}
 */
export function clsOf(shifts) {
  let best = { value: 0, target: "" };
  let sum = 0;
  let first = 0;
  let last = 0;
  let biggest = { value: 0, target: "" };
  for (const s of shifts) {
    if (s.hadRecentInput) continue;
    if (sum > 0 && (s.startTime - last > 1000 || s.startTime - first > 5000)) {
      sum = 0;
      biggest = { value: 0, target: "" };
    }
    if (sum === 0) first = s.startTime;
    sum += s.value;
    last = s.startTime;
    if (s.value > biggest.value) biggest = { value: s.value, target: s.target ?? "" };
    if (sum > best.value) best = { value: sum, target: biggest.target };
  }
  return best;
}

/**
 * The beacon body: `{ m: [{ r: route, n: metric, v: value, t?: target }] }`, at most
 * `MAX_VALUES` values, times rounded to milliseconds.
 * @param {{ route: string, metric: string, value: number, target?: string }[]} samples
 * @returns {string}
 */
export function beaconBody(samples) {
  const m = samples.slice(0, MAX_VALUES).map((s) => ({
    r: s.route,
    n: s.metric,
    v: s.metric === "CLS" ? Math.round(s.value * 1000) / 1000 : Math.round(s.value),
    ...(s.target ? { t: s.target.slice(0, 120) } : {}),
  }));
  return JSON.stringify({ m });
}

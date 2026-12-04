// Keeps the expected times of a page current. A page draws the snapshot with the expected times
// for the device's clock: at once, after each new snapshot, and once a minute, so a field that
// waits for its Anpfiff moves its times without a new event. The minute tick only computes; it
// draws only when a shown time (or the page's own `extra`, such as an overdue hint) changed.

import { wallClock, withExpectedTimes } from "./expected-times.js";
import { overdue } from "./overdue.js";
import { onLeave } from "./page.js";

/** How often a page computes its expected times again. */
export const TICK_MS = 60_000;

/** The device's clock now, as a wall-clock time of the tournament, or null. */
export const clockOf = (snapshot) => wallClock(Date.now(), snapshot.tournament?.timezone ?? "");

/** The snapshot with the expected times for the clock now, and that clock. */
export function forecastNow(snapshot) {
  const now = clockOf(snapshot);
  return { shown: withExpectedTimes(snapshot, now), now };
}

/** What the clock changes on a page that shows expected times. */
const changeKey = (shown, extra = null) =>
  JSON.stringify([shown.matches.map((m) => [m.id, m.expectedAt, m.expectedNotBefore]), extra]);

/**
 * `forecastNow` for a page that also shows overdue hints (organiser overview, helper page), with
 * the key of everything the clock changes there: expected times, and the stage and the minutes
 * of each overdue match.
 */
export function timingOf(snapshot) {
  const { shown, now } = forecastNow(snapshot);
  const late = shown.matches.flatMap((match) => {
    const over = overdue({ match, stages: shown.stages, now });
    return over ? [[match.id, over.level, over.minutes]] : [];
  });
  return { shown, now, key: changeKey(shown, late) };
}

/**
 * Runs `tick` once a minute while the page lives: one timer, stopped when nav.js leaves.
 *
 * @param {() => void} tick
 */
export function onEveryMinute(tick) {
  const timer = setInterval(tick, TICK_MS);
  onLeave(() => clearInterval(timer));
}

/**
 * The expected times of a page. `draw(shown)` gets the snapshot with the expected times for the
 * clock now: on `show` (a new snapshot), on `redraw` (the page changed what it shows), and on the
 * minute tick when an expected time changed. One timer per page; leaving the page (nav.js) stops
 * it.
 *
 * @param {{ draw: (shown: any) => void }} page
 */
export function createForecast({ draw }) {
  let snapshot = null;
  let drawn = null;
  const update = (always) => {
    if (!snapshot) return;
    const { shown } = forecastNow(snapshot);
    const key = changeKey(shown);
    if (!always && key === drawn) return;
    drawn = key;
    draw(shown);
  };
  onEveryMinute(() => update(false));
  return {
    /** Draws a new snapshot. */
    show(next) {
      snapshot = next;
      update(true);
    },
    /** Draws the current snapshot again, e.g. for a new filter. */
    redraw() {
      update(true);
    },
  };
}

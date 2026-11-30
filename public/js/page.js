// The life of a page module. nav.js shows a new page without a reload; before that, the old page
// module must stop what it started on `window` and `document` (listeners, live sockets), or it
// would act on a page that is gone. A module registers that with `onLeave`. Without nav.js
// (a normal page load), `leave` never runs and nothing changes.

/** @type {(() => void)[]} */
const leaving = [];

/**
 * Runs `fn` when the page is left without a reload.
 * @param {() => void} fn
 */
export function onLeave(fn) {
  leaving.push(fn);
}

/** Runs and forgets every `onLeave` function. An error in one does not stop the others. */
export function leave() {
  for (const fn of leaving.splice(0)) {
    try {
      fn();
    } catch {
      // The page is going away anyway.
    }
  }
}

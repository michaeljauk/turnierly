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

/**
 * The life of one page module: `alive` turns false when nav.js leaves the page. A module checks
 * it before it writes into the document or sends a command after an `await`: an answer that
 * arrives after the page change must not draw into the next page (it may be another tournament)
 * or act for it. `hook` is for tests.
 * @param {(fn: () => void) => void} [hook]
 * @returns {{ readonly alive: boolean }}
 */
export function pageLife(hook = onLeave) {
  let alive = true;
  hook(() => {
    alive = false;
  });
  return {
    get alive() {
      return alive;
    },
  };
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

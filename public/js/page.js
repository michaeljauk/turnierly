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
 * The life of one page module: `alive` turns false when nav.js leaves the page. A module binds
 * its requests to it with `whileAlive`: an answer that arrives after the page change must not
 * draw into the next page (it may be another tournament) or act for it. `hook` is for tests.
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

/** A promise that never settles: the code after its `await` never runs. */
const never = () => new Promise(() => {});

/**
 * `request` bound to the life of a page module. While the page lives, it calls `request` and
 * passes its answer on. Once nav.js left the page, it sends nothing, and an answer (or error)
 * that arrives later never settles: the code after `await` does not run, so it neither draws
 * into the next page (it may show another tournament) nor sends a command for it.
 * @template {unknown[]} A
 * @template R
 * @param {{ readonly alive: boolean }} life
 * @param {(...args: A) => Promise<R>} request
 * @returns {(...args: A) => Promise<R>}
 */
export function whileAlive(life, request) {
  return (...args) => {
    if (!life.alive) return never();
    return request(...args).then(
      (answer) => (life.alive ? answer : never()),
      (error) => (life.alive ? Promise.reject(error) : never()),
    );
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

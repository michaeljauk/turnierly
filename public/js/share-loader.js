// Loads the addresses of the share step and asks again after a failure, so a short loss of the
// network never leaves the page in a wrong state.

import { retryDelay } from "./share.js";

/**
 * @typedef {{ status: number, body: any }} Answer
 * @typedef {{
 *   fetchTargets: () => Promise<Answer>,
 *   onLoaded: (targets: any) => void,
 *   onFailed: (failure: { body: any, retryInMs: number }) => void,
 * }} LoaderInput
 */

/**
 * @param {LoaderInput} input
 */
export function createShareLoader({ fetchTargets, onLoaded, onFailed }) {
  /** The snapshot version the addresses were last asked for. */
  let askedFor = /** @type {number | null} */ (null);
  let failures = 0;
  let running = false;
  /** A reload was asked for while a load ran: that answer may predate the change. */
  let again = false;
  let timer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
  /** The addresses are not needed: a load that is still under way must not report. */
  let stopped = false;

  async function load() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const answer = await fetchTargets();
    running = false;
    if (stopped) {
      again = false;
      return;
    }
    if (again) {
      again = false;
      await load();
      return;
    }
    if (answer.status === 200) {
      failures = 0;
      onLoaded(answer.body);
      return;
    }
    failures += 1;
    const retryInMs = retryDelay(failures);
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, retryInMs);
    onFailed({ body: answer.body, retryInMs });
  }

  return {
    /** Loads once per snapshot version, and not while a retry is waiting. */
    ensure(/** @type {number} */ version) {
      if (askedFor === version || timer !== null) return;
      askedFor = version;
      stopped = false;
      void load();
    },
    /** Loads now, for example after a command changed the links. */
    reload(/** @type {number} */ version) {
      askedFor = version;
      stopped = false;
      return load();
    },
    /** The addresses are not needed now: ends the retries and drops the answer of a load under way. */
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      askedFor = null;
    },
    /** The page came with the addresses of this version. */
    loaded(/** @type {number} */ version) {
      askedFor = version;
    },
  };
}

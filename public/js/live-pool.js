// Live connections that outlive a page change without reload (nav.js). When the page leaves, its
// connection is parked for `PARK_MS` instead of closed; a page that opens the same socket path in
// that time takes it over, with the newest snapshot, so the organiser who goes from the wizard
// to the list and back keeps one socket and sees no reconnect. A parked connection that nobody
// takes over is closed.

import { connectLive } from "./live.js";
import { onLeave } from "./page.js";

export const PARK_MS = 20_000;

/** States after which a connection does not come back (live.js). It is not taken over. */
const FINAL = new Set(["linkRevoked", "notPublic", "closed"]);

/**
 * @typedef {{ onSnapshot: (snapshot: any) => void, onStatus?: (state: string, version: number) => void }} Owner
 * @type {Map<string, { conn: ReturnType<typeof connectLive>, owner: Owner | null, snapshot: any,
 *   state: string | null, timer: ReturnType<typeof setTimeout> | undefined }>}
 */
const pool = new Map();

/**
 * `connectLive` with the same options, shared across page changes without reload.
 * `connect` is for tests.
 * @param {Parameters<typeof connectLive>[0]} options
 * @param {{ connect?: typeof connectLive, leaveHook?: (fn: () => void) => void }} [deps]
 * @returns {ReturnType<typeof connectLive>}
 */
export function connectShared(options, deps = {}) {
  const connect = deps.connect ?? connectLive;
  const hook = deps.leaveHook ?? onLeave;
  let entry = pool.get(options.wsPath);
  if (entry && entry.owner === null && FINAL.has(entry.state ?? "")) {
    clearTimeout(entry.timer);
    pool.delete(options.wsPath);
    entry.conn.close();
    entry = undefined;
  }
  if (entry && entry.owner === null) {
    clearTimeout(entry.timer);
    entry.owner = options;
    if (entry.snapshot && entry.snapshot.version > (options.version ?? -1)) {
      options.onSnapshot(entry.snapshot);
    }
    if (entry.state) options.onStatus?.(entry.state, entry.conn.version);
  } else {
    // A second page module on the same path while the first still owns it does not happen with
    // nav.js; if it does, the first connection stays with its owner and this one is separate.
    const fresh = {
      conn: /** @type {any} */ (null),
      owner: /** @type {Owner | null} */ (options),
      snapshot: null,
      state: /** @type {string | null} */ (null),
      timer: /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined),
    };
    fresh.conn = connect({
      ...options,
      onSnapshot: (snapshot) => {
        fresh.snapshot = snapshot;
        fresh.owner?.onSnapshot(snapshot);
      },
      onStatus: (state, version) => {
        fresh.state = state;
        fresh.owner?.onStatus?.(state, version);
      },
    });
    if (!entry) pool.set(options.wsPath, fresh);
    entry = fresh;
  }
  const own = entry;
  hook(() => {
    if (pool.get(options.wsPath) !== own) {
      own.conn.close();
      return;
    }
    own.owner = null;
    own.timer = setTimeout(() => {
      if (own.owner !== null) return;
      pool.delete(options.wsPath);
      own.conn.close();
    }, PARK_MS);
  });
  return own.conn;
}

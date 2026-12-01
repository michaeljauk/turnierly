// What a page does with the answer to a command it already shows, and with a live update. The
// answer carries the new version, but not the organiser state, so a page that took only the
// version while another organiser wrote in between would build its next command from old state.

/**
 * `reload` is true when the answer skips a version that the command was not sent against:
 * someone else wrote between the version of the command and this change, so the page must load
 * the state again. Otherwise the page takes the new version and keeps its view. The version of
 * the command is the one it was sent with, not the one the page holds now: a live update can
 * raise the page version while the command is on its way.
 *
 * @template {{ version: number }} Snap
 * @param {Snap} snap What the page holds.
 * @param {{ version: number }} answer
 * @param {number} sentVersion The version the command was sent against.
 * @returns {{ snap: Snap, reload: boolean }}
 */
export function adoptAnswer(snap, answer, sentVersion) {
  if (answer.version > sentVersion + 1) return { snap, reload: true };
  return { snap: { ...snap, version: Math.max(snap.version, answer.version) }, reload: false };
}

/**
 * The page takes a live update or a fresh read unless it is older than what the page holds. The
 * room's version only grows, so an older snapshot is a late socket frame or a slow read that a
 * reload or a command answer already passed. `changed` is true when the page holds a new version.
 *
 * @template {{ version: number }} Snap
 * @param {Snap} held What the page holds.
 * @param {Snap} next
 * @returns {{ snap: Snap, changed: boolean }}
 */
export function takeNewerSnapshot(held, next) {
  if (next.version < held.version) return { snap: held, changed: false };
  return { snap: next, changed: next.version !== held.version };
}

/**
 * Builds the function that reads the organiser state again. The page compares the read with what
 * it holds when the read arrives, not when it started, so a read that a live update or an answer
 * passed in the meantime does not bring back an older state.
 *
 * @template {{ version: number }} Snap
 * @param {object} io
 * @param {() => Promise<{ status: number, body: Snap }>} io.read
 * @param {() => Snap} io.getSnap
 * @param {(snap: Snap) => void} io.setSnap
 * @param {() => void} io.onUnauthorized
 * @returns {() => Promise<void>}
 */
export function createReload({ read, getSnap, setSnap, onUnauthorized }) {
  return async () => {
    const res = await read();
    if (res.status === 200) setSnap(takeNewerSnapshot(getSnap(), res.body).snap);
    else if (res.status === 401) onUnauthorized();
  };
}

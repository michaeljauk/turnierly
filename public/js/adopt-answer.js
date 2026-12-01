// What a page does with the answer to a command it already shows. The answer carries the new
// version, but not the organiser state, so a page that took only the version while another
// organiser wrote in between would build its next command from old state.

/**
 * `reload` is true when the answer skips a version the page never saw: someone else wrote
 * between the page's version and this change, so the page must load the state again. Otherwise
 * the page takes the new version and keeps its view.
 *
 * @template {{ version: number }} Snap
 * @param {Snap} snap What the page holds.
 * @param {{ version: number }} answer
 * @returns {{ snap: Snap, reload: boolean }}
 */
export function adoptAnswer(snap, answer) {
  if (answer.version > snap.version + 1) return { snap, reload: true };
  return { snap: { ...snap, version: Math.max(snap.version, answer.version) }, reload: false };
}

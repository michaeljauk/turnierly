// What a results row keeps when the state changes on another device. The row is always drawn
// fresh, so its score and buttons are current. This module decides what the organiser's own
// input does to the fresh row: typed values come along only into a match that did not change.
// Pure, so that a test can run it without a page.

/**
 * @typedef {{
 *   key: string,
 *   typed: Record<string, string>,
 *   focus: string | null,
 *   caret: number | null,
 * }} RowInput What a row held before the redraw: the key of its match, the values the organiser
 *   typed (by control name), the control with the focus and the caret in it.
 * @typedef {{
 *   typed: Record<string, string>,
 *   focus: string | null,
 *   caret: number | null,
 *   dropped: boolean,
 * }} KeptInput What the fresh row gets back; `dropped` is true when a typed value was not carried.
 */

/**
 * The key of a match as a result row shows it. Two equal keys mean the row looks the same.
 *
 * @param {{ status: string, score: unknown, penalties: unknown, home: unknown, away: unknown }} match
 */
export const resultKey = ({ status, score, penalties, home, away }) =>
  JSON.stringify([status, score, penalties, home, away]);

/**
 * Decides what the fresh row takes over from the row before. The focus always returns to the
 * control with the same name. Typed values return only when the match is unchanged; after a
 * change they would be an entry for a state that no longer exists.
 *
 * @param {{ before: RowInput, freshKey: string | null }} change `freshKey` is null when the
 *   match has no row any more.
 * @returns {KeptInput}
 */
export function keepRowInput({ before, freshKey }) {
  const hadTyped = Object.keys(before.typed).length > 0;
  if (freshKey === null) return { typed: {}, focus: null, caret: null, dropped: hadTyped };
  const unchanged = freshKey === before.key;
  return {
    typed: unchanged ? before.typed : {},
    focus: before.focus,
    caret: before.caret,
    dropped: hadTyped && !unchanged,
  };
}

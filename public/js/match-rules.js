// The rules for a deciding penalty shoot-out. The room and the helper page both import them, so
// the page offers a shoot-out exactly where the room accepts one.

/**
 * True when the match must end with a winner: a knockout match, one outside every group. A
 * level knockout match then needs a deciding penalty shoot-out before it can finish.
 *
 * @param {{ groupId?: string | null }} match
 * @returns {boolean}
 */
export function needsWinner(match) {
  return match.groupId === undefined || match.groupId === null;
}

/**
 * True when a shoot-out result names a winner. A level result decides nothing.
 *
 * @param {{ home: number, away: number }} penalties
 * @returns {boolean}
 */
export function decidingPenalties(penalties) {
  return penalties.home !== penalties.away;
}

/**
 * True when the match may record a shoot-out: a knockout match, or a group match of a
 * tournament that breaks group ties by the shoot-outs of the direct matches (`penalties` in the
 * tiebreak order).
 *
 * @param {{ groupId?: string | null }} match
 * @param {readonly string[]} tiebreakOrder
 * @returns {boolean}
 */
export function penaltiesAllowed(match, tiebreakOrder) {
  return needsWinner(match) || tiebreakOrder.includes("penalties");
}

// The name of a knockout round. A match that decides a place says so (final, third place). The
// rounds before the final have no name in the data: they follow from how far the round is from
// the final of the same stage. Pure, so that a test can run it without a page.

/**
 * @typedef {{ stageId: string, groupId: string | null, round: number,
 *   decides: { winner: number, loser: number } | null }} KnockoutMatch
 */

/**
 * "semifinal" or "quarterfinal" for a knockout match that decides no place, else null.
 * @param {KnockoutMatch} match
 * @param {readonly KnockoutMatch[]} matches Every match of the tournament.
 * @returns {"semifinal" | "quarterfinal" | null}
 */
export function knockoutRound(match, matches) {
  if (match.groupId !== null || match.decides) return null;
  const final = matches.find((m) => m.stageId === match.stageId && m.decides?.winner === 1);
  if (!final) return null;
  const roundsBeforeFinal = final.round - match.round;
  if (roundsBeforeFinal === 1) return "semifinal";
  if (roundsBeforeFinal === 2) return "quarterfinal";
  return null;
}

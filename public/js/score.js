// The text parts of a result. Pure, so that a test can run it without a page.

/**
 * The main score and, after a penalty shoot-out, the penalty text, both ready to show.
 *
 * @param {{ score: { home: number, away: number } | null, penalties: object | null }} match
 * @param {(penalties: object) => string} penaltyText Formats the shoot-out ("4:3 n. N.").
 * @returns {{ main: string, penalty: string | null }}
 */
export function scoreParts(match, penaltyText) {
  if (!match.score) return { main: "", penalty: null };
  return {
    main: `${match.score.home}:${match.score.away}`,
    penalty: match.penalties ? penaltyText(match.penalties) : null,
  };
}

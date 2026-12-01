// Types of score.js for the tests. Not used by the pages.
export function scoreParts(
  match: {
    score: { home: number; away: number } | null;
    penalties: { home: number; away: number } | null;
  },
  penaltyText: (penalties: { home: number; away: number }) => string,
): { main: string; penalty: string | null };

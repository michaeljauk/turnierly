// Types of score.js for the tests. Not used by the pages.
export function scoreParts(
  match: {
    score: { home: number; away: number } | null;
    penalties: { home: number; away: number } | null;
  },
  penaltyText: (penalties: { home: number; away: number }) => string,
): { main: string; penalty: string | null };
export function resultLine(
  score: { home: number; away: number },
  penalties: { home: number; away: number } | null,
  penaltyText: (penalties: { home: number; away: number }) => string,
): string;

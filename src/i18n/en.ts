/**
 * English messages. This file defines the shape every other locale must match.
 * Plain strings for fixed text, functions for text with values.
 */
const ordinal = (n: number): string => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
};

export const en = {
  app: {
    name: "turnierly",
    tagline: "Plan football tournaments.",
    status: "Early development. Not ready for use.",
  },
  placeholder: {
    groupRank: (rank: number, group: string): string => `${ordinal(rank)} ${group}`,
    matchWinner: (match: number | string): string => `Winner match ${match}`,
    matchLoser: (match: number | string): string => `Loser match ${match}`,
    bestOfRank: (position: number, rank: number): string =>
      `${ordinal(position)} best of the ${ordinal(rank)}-placed teams`,
    unknownTeam: "Unknown team",
  },
};

export type Messages = typeof en;

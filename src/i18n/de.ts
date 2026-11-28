import type { Messages } from "./en";

export const de: Messages = {
  app: {
    name: "turnierly",
    tagline: "Fußballturniere planen.",
    status: "In früher Entwicklung. Noch nicht einsatzbereit.",
  },
  placeholder: {
    groupRank: (rank, group) => `${rank}. ${group}`,
    matchWinner: (match) => `Sieger Spiel ${match}`,
    matchLoser: (match) => `Verlierer Spiel ${match}`,
    bestOfRank: (position, rank) => `${position}. Bester der ${rank}. Plätze`,
    unknownTeam: "Unbekanntes Team",
  },
};

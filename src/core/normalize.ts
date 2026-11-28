import { DEFAULT_TIEBREAK_ORDER, type TournamentState } from "./types";

/** The array's object entries; anything else becomes an empty list. */
const list = <T>(value: unknown): T[] =>
  Array.isArray(value) ? (value.filter((v) => typeof v === "object" && v !== null) as T[]) : [];

/**
 * Fills the gaps of a stored state, so the pure functions never throw on data from an older
 * version: missing collections become empty, a missing tiebreak order becomes the default, a
 * group without entrants gets an empty list. Malformed refs stay as they are; the evaluation
 * treats them as unknown and reports an issue.
 */
export function normalizeState(state: TournamentState): TournamentState {
  const raw = (typeof state === "object" && state !== null ? state : {}) as Partial<
    Record<keyof TournamentState, unknown>
  >;
  const settings = (
    typeof raw.settings === "object" && raw.settings !== null ? raw.settings : {}
  ) as Partial<TournamentState["settings"]>;
  return {
    settings: {
      points: settings.points ?? { win: 3, draw: 1, loss: 0 },
      tiebreakOrder: Array.isArray(settings.tiebreakOrder)
        ? settings.tiebreakOrder
        : [...DEFAULT_TIEBREAK_ORDER],
      timezone: settings.timezone ?? "Europe/Vienna",
      startAt: settings.startAt ?? "",
      ...(settings.lotSeed === undefined ? {} : { lotSeed: settings.lotSeed }),
    },
    teams: list(raw.teams),
    stages: list(raw.stages),
    groups: list<TournamentState["groups"][number]>(raw.groups).map((g) => ({
      ...g,
      // Entrants keep malformed entries (e.g. null), so validation can name them.
      entrants: Array.isArray(g.entrants) ? g.entrants : [],
    })),
    matches: list(raw.matches),
    overrides: list(raw.overrides),
    shootouts: list(raw.shootouts),
  };
}

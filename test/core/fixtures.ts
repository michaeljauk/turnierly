import type {
  Group,
  Match,
  ParticipantRef,
  Stage,
  Team,
  TournamentSettings,
  TournamentState,
} from "../../src/core/types";

export const settings = (overrides: Partial<TournamentSettings> = {}): TournamentSettings => ({
  points: { win: 3, draw: 1, loss: 0 },
  tiebreakOrder: ["points", "goalDifference", "goalsFor", "headToHead", "lots"],
  timezone: "Europe/Vienna",
  startAt: "2027-01-09T09:00",
  // A drawn seed, as the Durable Object stores it after the first draw.
  lotSeed: "5f0c2a9e41b7d3866e2f9a1c0b4d7e53",
  ...overrides,
});

export const team = (id: string): Team => ({ id, name: `FC ${id}` });
export const ref = (teamId: string): ParticipantRef => ({ kind: "team", teamId });

export const groupStage = (overrides: Partial<Stage> = {}): Stage => ({
  id: "groups",
  kind: "group",
  order: 1,
  matchMinutes: 12,
  pauseMinutes: 2,
  fields: 1,
  ...overrides,
});

export const group = (id: string, teamIds: string[], stageId = "groups"): Group => ({
  id,
  stageId,
  name: `Gruppe ${id}`,
  entrants: teamIds.map(ref),
});

let counter = 0;
/** A final group match "home h:a away". */
export const result = (
  groupId: string,
  home: string,
  h: number,
  a: number,
  away: string,
  extra: Partial<Match> = {},
): Match => {
  counter++;
  return {
    id: `x${counter}`,
    number: counter,
    stageId: "groups",
    groupId,
    field: 1,
    round: 1,
    scheduledAt: "2027-01-09T09:00",
    home: ref(home),
    away: ref(away),
    score: { home: h, away: a },
    penalties: null,
    status: "final",
    ...extra,
  };
};

export const state = (partial: Partial<TournamentState>): TournamentState => ({
  settings: settings(),
  teams: [],
  stages: [],
  groups: [],
  matches: [],
  overrides: [],
  ...partial,
});

/** Sets a final score on the match with the given id. */
export const play = (
  matches: Match[],
  id: string,
  home: number,
  away: number,
  penalties: { home: number; away: number } | null = null,
): void => {
  const m = matches.find((x) => x.id === id);
  if (!m) throw new Error(`no match ${id}`);
  m.score = { home, away };
  m.penalties = penalties;
  m.status = "final";
};

/**
 * Domain types of the tournament core. Everything in `src/core/` is pure logic: no I/O, no
 * Workers runtime, no database. Times are local wall-clock strings in the tournament timezone.
 */

/** Local wall-clock time "YYYY-MM-DDTHH:MM" in the tournament timezone, without an offset. */
export type LocalDateTime = string;

/**
 * Tiebreak criteria for a group table. `points` is a criterion like the others, so an
 * organiser can put head-to-head first if the rules ask for it. A manual override is always the
 * last stage and is not part of this list.
 */
export const TIEBREAK_CRITERIA = [
  "points",
  "goalDifference",
  "goalsFor",
  "headToHead",
  "penalties",
  "shootout",
  "lots",
] as const;
export type TiebreakCriterion = (typeof TIEBREAK_CRITERIA)[number];

/**
 * Default order for a new tournament. Federations and tournament rules differ (some put
 * head-to-head before goal difference, youth indoor rules often use a shoot-out after the
 * group), so every tournament sets its own order.
 */
export const DEFAULT_TIEBREAK_ORDER: readonly TiebreakCriterion[] = [
  "points",
  "goalDifference",
  "goalsFor",
  "headToHead",
  "lots",
];

export interface PointsRule {
  win: number;
  draw: number;
  loss: number;
}

export interface TournamentSettings {
  points: PointsRule;
  /** Ordered criteria, at least one. Criteria that are not listed are not applied. */
  tiebreakOrder: TiebreakCriterion[];
  /** IANA timezone, e.g. "Europe/Vienna". The core does not convert times; the view does. */
  timezone: string;
  startAt: LocalDateTime;
  /**
   * Seed for drawing lots. It must not be known before the draw: it is absent when the
   * tournament is created, and the Durable Object generates it with a cryptographic random
   * source when the organiser triggers the first draw. Until then a tie that needs lots stays
   * shared and its rows show `needsDecider: "lots"`. The seed never goes into public output.
   * Lots hash the seed with the group (or best-of scope) and the team, so the draw is
   * reproducible and visible as "lots".
   */
  lotSeed?: string;
}

export interface Team {
  id: string;
  name: string;
  shortName?: string;
}

export type StageKind = "group" | "bracket";

export interface Stage {
  id: string;
  kind: StageKind;
  /** Play order of the stages, ascending. */
  order: number;
  matchMinutes: number;
  pauseMinutes: number;
  /** Number of fields this stage uses. Matches get field 1..fields. */
  fields: number;
  /** Group stages: 1 = single round robin (default), 2 = home and away. */
  legs?: 1 | 2;
}

/**
 * A team slot. Either a fixed team or a source that names the team once it is decided.
 * `bestOfRank`: the `position`-th best of all teams on `rank` in the groups of `stageId`.
 */
export type ParticipantRef =
  | { kind: "team"; teamId: string }
  | { kind: "groupRank"; groupId: string; rank: number }
  | { kind: "matchWinner"; matchId: string }
  | { kind: "matchLoser"; matchId: string }
  | { kind: "bestOfRank"; stageId: string; rank: number; position: number };

export interface Group {
  id: string;
  stageId: string;
  /** Display name including the word, e.g. "Gruppe A" or "Finalrunde". */
  name: string;
  /** Entrants in seed order. Fixed teams in the first stage, sources in later stages. */
  entrants: ParticipantRef[];
  /** If set, rank r in this group is final place `placesFrom + r - 1` of the tournament. */
  placesFrom?: number;
}

export type MatchStatus = "scheduled" | "live" | "final";

export interface Score {
  home: number;
  away: number;
}

export interface Match {
  id: string;
  /** Running display number across the tournament, used in labels like "Sieger Spiel 12". */
  number: number;
  stageId: string;
  groupId?: string;
  field: number;
  /** Round within the group (round robin) or the bracket (1 = first knockout round). */
  round: number;
  scheduledAt: LocalDateTime;
  home: ParticipantRef;
  away: ParticipantRef;
  score: Score | null;
  /** Shoot-out result. A knockout match that ends level is decided by it. */
  penalties: Score | null;
  status: MatchStatus;
  /**
   * The times at which the room received Anpfiff and Abpfiff, wall-clock times like `scheduledAt`.
   * Absent before the match started or ended, and in rooms from before they were recorded.
   */
  startedAt?: LocalDateTime;
  finishedAt?: LocalDateTime;
  /** Final places this match decides, e.g. final = { winner: 1, loser: 2 }. */
  decides?: { winner: number; loser: number };
}

/** Manual placement, the last stage after all criteria. Shown with its reason. */
export interface RankOverride {
  stageId: string;
  groupId: string;
  teamId: string;
  rank: number;
  reason: string;
}

/**
 * Result of a tiebreak shoot-out held after a group (criterion `shootout`), e.g. a 10 m
 * shoot-out among three teams level on everything. `teamIds` is the order of the result, best
 * first, and must name exactly the tied teams. This is not the shoot-out inside a match
 * (`Match.penalties`, criterion `penalties`).
 */
export interface TiebreakShootout {
  groupId: string;
  teamIds: string[];
}

/** Everything the pure evaluation needs. Mirrors what the Durable Object stores. */
export interface TournamentState {
  settings: TournamentSettings;
  teams: Team[];
  stages: Stage[];
  groups: Group[];
  matches: Match[];
  overrides: RankOverride[];
  shootouts?: TiebreakShootout[];
}

import { wallClock, withExpectedTimes } from "../../public/js/expected-times.js";
import { DEFAULT_FIELD_NOUN, type FieldNoun } from "../../public/js/fields.js";
import { type FinalRanking, finalRanking } from "../core/final-ranking";
import type { Issue } from "../core/issues";
import {
  type Evaluation,
  evaluateTournament,
  type Participant,
  type PlaceholderLabel,
} from "../core/resolve";
import { type Conflict, scheduleConflicts } from "../core/schedule";
import type { StandingRow } from "../core/standings";
import { validateTournament } from "../core/validate";
import type {
  MatchStatus,
  PointsRule,
  Score,
  StageKind,
  TiebreakCriterion,
  TournamentState,
} from "../core/types";
import { type PublishBlocker, publishBlockers } from "./publish";
import type { HelperLinkInfo, RoomMeta, Sponsor } from "./types";

/**
 * The public view model of a tournament, API version v1. The room computes it after every
 * write. It is the single source for the public page, the TV view, the widget and
 * `/api/v1/tournaments/:slug`. Field names are stable within v1; optional values are `null`,
 * never absent. Shape documented in docs/api.md.
 */
export interface PublicSnapshot {
  apiVersion: "v1";
  version: number;
  updatedAt: string;
  tournament: {
    slug: string;
    name: string;
    date: string;
    venue: string | null;
    timezone: string;
    startAt: string;
    points: PointsRule;
    tiebreakOrder: TiebreakCriterion[];
    /** The organiser drew lots. The seed itself is never public. */
    lotsDrawn: boolean;
    sponsor: Sponsor | null;
    /**
     * The organiser hides the ranking (youth tournaments). Public snapshots then carry no table
     * rows, no live table, no shoot-out order and no final ranking rows.
     */
    hideRanking: boolean;
    /** What the pages call a playing area. A snapshot of an older server has no such key. */
    fieldNoun: FieldNoun;
    /**
     * The organiser shows expected times (default). Off, every `expectedAt` is null. A snapshot
     * of an older server has no such key.
     */
    showExpectedTimes: boolean;
  };
  teams: { id: string; name: string; shortName: string | null }[];
  stages: {
    id: string;
    kind: StageKind;
    order: number;
    matchMinutes: number;
    pauseMinutes: number;
    fields: number;
    legs: 1 | 2;
  }[];
  groups: SnapshotGroup[];
  matches: SnapshotMatch[];
  /** Match ids: running now, next to play (up to 8), latest results (up to 8, newest first). */
  live: string[];
  next: string[];
  recent: string[];
  finalRanking: FinalRanking;
}

/**
 * What a helper link gets: the public snapshot plus the client ids of the link's newest stored
 * entries, newest first. The helper page skips a queued entry whose id is in the list.
 */
export interface HelperSnapshot extends PublicSnapshot {
  storedClientIds: string[];
}

/** Placeholder text parts. Like the core's label, with `null` for an unknown match number. */
export type SnapshotLabel =
  | Exclude<PlaceholderLabel, { key: "matchWinner" | "matchLoser" }>
  | { key: "matchWinner" | "matchLoser"; matchNumber: number | null };

export type SnapshotParticipant =
  | { kind: "team"; teamId: string }
  | { kind: "placeholder"; label: SnapshotLabel };

export interface SnapshotRow {
  rank: number;
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  tiedWith: string[];
  decidedBy: string | null;
  shared: boolean;
  needsDecider: "shootout" | "lots" | null;
  overrideReason: string | null;
}

export interface SnapshotGroup {
  id: string;
  stageId: string;
  name: string;
  placesFrom: number | null;
  entrants: SnapshotParticipant[];
  /** Table from final results. */
  table: { complete: boolean; rows: SnapshotRow[] };
  /** Provisional table that counts running matches, while a match of the group is live. */
  liveTable: { rows: SnapshotRow[] } | null;
  /** Result of a tiebreak shoot-out after the group, best first. */
  shootout: string[] | null;
}

export interface SnapshotMatch {
  id: string;
  number: number;
  stageId: string;
  groupId: string | null;
  round: number;
  field: number;
  scheduledAt: string;
  status: MatchStatus;
  /** The times at which the room received Anpfiff and Abpfiff, like `scheduledAt`, or null. */
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * Expected kick-off of a match that has not started, as of `updatedAt`
   * (`withExpectedTimes`): `scheduledAt` while on time, else later. Null for a live or final
   * match and when the organiser switched expected times off.
   */
  expectedAt: string | null;
  /** `expectedAt` is a lower bound: an open slot waits for a match that has not started. */
  expectedNotBefore: boolean;
  home: SnapshotParticipant;
  away: SnapshotParticipant;
  score: Score | null;
  penalties: Score | null;
  /** Level knockout match that needs a deciding shoot-out before it can finish. */
  needsPenalties: boolean;
  decides: { winner: number; loser: number } | null;
}

/** What the organiser sees on top of the public view. Never sent to the public. */
export interface AdminSnapshot extends PublicSnapshot {
  visibility: RoomMeta["visibility"];
  /** The editable state, without the lot seed. */
  state: TournamentState;
  issues: Issue[];
  conflicts: Conflict[];
  helperLinks: HelperLinkInfo[];
  /** What the tournament still needs before it can go public (`publishBlockers`). */
  publishMissing: PublishBlocker[];
}

const LIST_LIMIT = 8;

const label = (l: PlaceholderLabel): SnapshotLabel =>
  l.key === "matchWinner" || l.key === "matchLoser"
    ? { key: l.key, matchNumber: l.matchNumber ?? null }
    : l;

const participant = (p: Participant): SnapshotParticipant =>
  p.kind === "team"
    ? { kind: "team", teamId: p.teamId }
    : { kind: "placeholder", label: label(p.label) };

const row = (r: StandingRow): SnapshotRow => ({
  rank: r.rank,
  teamId: r.teamId,
  played: r.played,
  won: r.won,
  drawn: r.drawn,
  lost: r.lost,
  goalsFor: r.goalsFor,
  goalsAgainst: r.goalsAgainst,
  goalDifference: r.goalDifference,
  points: r.points,
  tiedWith: r.tiedWith,
  decidedBy: r.decidedBy,
  shared: r.shared,
  needsDecider: r.needsDecider,
  overrideReason: r.overrideReason ?? null,
});

/** Removes the lot seed. Everything that leaves the room goes through this. */
export function withoutSeed(state: TournamentState): TournamentState {
  const { lotSeed: _seed, ...settings } = state.settings;
  return { ...state, settings };
}

/**
 * The public snapshot. With `hideRanking` set, the ranking leaves out of it: every public view
 * and the public API read this, so none of them can show it.
 */
export function buildPublicSnapshot(
  meta: RoomMeta,
  state: TournamentState,
  version: number,
  updatedAt: string,
  evaluation: Evaluation = evaluateTournament(state),
): PublicSnapshot {
  const full = buildFullSnapshot(meta, state, version, updatedAt, evaluation);
  if (!full.tournament.hideRanking) return full;
  const rankFed = new Set(
    state.groups.filter((g) => g.entrants.some((e) => e.kind !== "team")).map((g) => g.id),
  );
  return withoutRanking(full, rankFed);
}

/**
 * Removes table rows, live tables, shoot-out orders and final ranking rows. Groups whose
 * entrants come from ranks (`rankFed`) list their decided teams by name, before the open
 * places: in plan order they would read 1A, 1B, 2A, 2B and show every rank.
 */
export function withoutRanking(
  snapshot: PublicSnapshot,
  rankFed: ReadonlySet<string> = new Set(),
): PublicSnapshot {
  const names = new Map(snapshot.teams.map((t) => [t.id, t.name]));
  const byName = (a: string, b: string): number =>
    (names.get(a) ?? a).localeCompare(names.get(b) ?? b, "de") || a.localeCompare(b);
  const entrants = (list: SnapshotParticipant[]): SnapshotParticipant[] => {
    const teams = list
      .flatMap((p) => (p.kind === "team" ? [p.teamId] : []))
      .sort(byName)
      .map((teamId): SnapshotParticipant => ({ kind: "team", teamId }));
    return [...teams, ...list.filter((p) => p.kind !== "team")];
  };
  return {
    ...snapshot,
    groups: snapshot.groups.map((g) => ({
      ...g,
      entrants: rankFed.has(g.id) ? entrants(g.entrants) : g.entrants,
      table: { complete: g.table.complete, rows: [] },
      liveTable: null,
      shootout: null,
    })),
    finalRanking: { complete: snapshot.finalRanking.complete, rows: [] },
  };
}

/** The snapshot with the ranking, also when the organiser hides it. Organisers see this. */
function buildFullSnapshot(
  meta: RoomMeta,
  state: TournamentState,
  version: number,
  updatedAt: string,
  evaluation: Evaluation,
): PublicSnapshot {
  const anyLive = state.matches.some((m) => m.status === "live");
  const live = anyLive ? evaluateTournament(state, { includeLive: true }) : undefined;
  const liveGroups = new Set(
    state.matches.filter((m) => m.status === "live" && m.groupId).map((m) => m.groupId),
  );
  const sorted = [...state.matches].sort(
    (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.number - b.number,
  );
  const s = state.settings;
  // Expected times as of the snapshot's own time, so the same state always gives the same body.
  return withExpectedTimes(
    {
      apiVersion: "v1" as const,
      version,
      updatedAt,
      tournament: {
        slug: meta.slug,
        name: meta.name,
        date: meta.date,
        venue: meta.venue,
        timezone: s.timezone,
        startAt: s.startAt,
        points: s.points,
        tiebreakOrder: s.tiebreakOrder,
        lotsDrawn: s.lotSeed !== undefined,
        sponsor: meta.sponsor ?? null,
        hideRanking: meta.hideRanking ?? false,
        fieldNoun: meta.fieldNoun ?? DEFAULT_FIELD_NOUN,
        showExpectedTimes: meta.showExpectedTimes ?? true,
      },
      teams: state.teams.map((t) => ({ id: t.id, name: t.name, shortName: t.shortName ?? null })),
      stages: [...state.stages]
        .sort((a, b) => a.order - b.order)
        .map((st) => ({
          id: st.id,
          kind: st.kind,
          order: st.order,
          matchMinutes: st.matchMinutes,
          pauseMinutes: st.pauseMinutes,
          fields: st.fields,
          legs: st.legs ?? 1,
        })),
      groups: state.groups.map((g) => {
        const table = evaluation.tables[g.id];
        const liveTable = liveGroups.has(g.id) ? live?.tables[g.id] : undefined;
        return {
          id: g.id,
          stageId: g.stageId,
          name: g.name,
          placesFrom: g.placesFrom ?? null,
          entrants: (evaluation.entrants[g.id] ?? []).map(participant),
          table: { complete: table?.complete ?? false, rows: (table?.rows ?? []).map(row) },
          liveTable: liveTable ? { rows: liveTable.rows.map(row) } : null,
          shootout: state.shootouts?.find((x) => x.groupId === g.id)?.teamIds ?? null,
        };
      }),
      matches: sorted.map((m): Omit<SnapshotMatch, "expectedAt" | "expectedNotBefore"> => {
        const p = evaluation.participants[m.id];
        return {
          id: m.id,
          number: m.number,
          stageId: m.stageId,
          groupId: m.groupId ?? null,
          round: m.round,
          field: m.field,
          scheduledAt: m.scheduledAt,
          status: m.status,
          startedAt: m.startedAt ?? null,
          finishedAt: m.finishedAt ?? null,
          home: p ? participant(p.home) : { kind: "placeholder", label: { key: "unknownTeam" } },
          away: p ? participant(p.away) : { kind: "placeholder", label: { key: "unknownTeam" } },
          score: m.score,
          penalties: m.penalties,
          needsPenalties: p?.needsPenalties ?? false,
          decides: m.decides ?? null,
        };
      }),
      live: sorted.filter((m) => m.status === "live").map((m) => m.id),
      next: sorted
        .filter((m) => m.status === "scheduled")
        .slice(0, LIST_LIMIT)
        .map((m) => m.id),
      recent: sorted
        .filter((m) => m.status === "final")
        .reverse()
        .slice(0, LIST_LIMIT)
        .map((m) => m.id),
      finalRanking: finalRanking(state, evaluation),
    },
    wallClock(updatedAt, s.timezone),
  );
}

export function buildAdminSnapshot(
  meta: RoomMeta,
  state: TournamentState,
  version: number,
  updatedAt: string,
): AdminSnapshot {
  const evaluation = evaluateTournament(state);
  return {
    ...buildFullSnapshot(meta, state, version, updatedAt, evaluation),
    visibility: meta.visibility,
    state: withoutSeed(state),
    issues: validateTournament(state),
    conflicts: scheduleConflicts(state),
    helperLinks: meta.helperLinks,
    publishMissing: publishBlockers(state),
  };
}

import { needsWinner } from "../../public/js/match-rules.js";
import type { Messages } from "../i18n";
import { type Issue, IssueList } from "./issues";
import { normalizeState } from "./normalize";
import { isParticipantRef, refKey } from "./refs";
import { type GroupTable, groupTable, lotValue, type StandingRow } from "./standings";
import type { Match, ParticipantRef, TournamentState } from "./types";

/**
 * What a placeholder shows until its source is decided. The view formats it per locale. The ids
 * name the source, so a reader of the snapshot knows which matches decide the slot.
 */
export type PlaceholderLabel =
  | { key: "groupRank"; rank: number; groupName: string; groupId: string }
  | { key: "matchWinner"; matchNumber: number | undefined }
  | { key: "matchLoser"; matchNumber: number | undefined }
  | { key: "bestOfRank"; rank: number; position: number; stageId: string }
  | { key: "unknownTeam" };

export type Participant =
  | { kind: "team"; teamId: string }
  | { kind: "placeholder"; ref: ParticipantRef; label: PlaceholderLabel };

export interface EvaluatedMatch {
  home: Participant;
  away: Participant;
  /**
   * A knockout match (no group) is level after full time and has no deciding shoot-out yet.
   * Live entry must ask for the shoot-out before it lets the helper finish the match.
   */
  needsPenalties: boolean;
}

export interface Evaluation {
  /** Group tables by group id. */
  tables: Record<string, GroupTable>;
  /** Home and away of every match, resolved where the source is decided. */
  participants: Record<string, EvaluatedMatch>;
  /** Entrants of every group, resolved where the source is decided. */
  entrants: Record<string, Participant[]>;
  /** Cycles, unknown refs and overrides that did not apply. The view stays usable. */
  issues: Issue[];
  /** The team behind a ref, or undefined while the source is open. */
  teamOf(ref: ParticipantRef): string | undefined;
}

export interface EvaluateOptions {
  /** Count live scores in the tables. Refs still resolve only from final results. */
  includeLive?: boolean;
}

/**
 * Resolves every ref and computes every group table. Resolution is lazy and memoized, so the
 * stage order in the input does not matter. A ref is decided when:
 * - team: the team exists;
 * - groupRank: the group is complete and the rank is not shared;
 * - matchWinner and matchLoser: the match is final and the score or the shoot-out has a winner;
 * - bestOfRank: every group of the stage is complete and the position is not tied.
 * It never throws on bad data: a cycle or an unknown id leaves a placeholder and an issue, so
 * one bad edit cannot break the public plan or the TV view.
 */
export function evaluateTournament(
  input: TournamentState,
  options: EvaluateOptions = {},
): Evaluation {
  const state = normalizeState(input);
  const issues = new IssueList();
  const teams = new Set(state.teams.map((t) => t.id));
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const stages = new Map(state.stages.map((s) => [s.id, s]));
  const matches = new Map(state.matches.map((m) => [m.id, m]));
  const tableMemo = new Map<string, GroupTable>();
  const teamMemo = new Map<string, string | undefined>();
  const visiting = new Set<string>();

  const guard = <T>(key: string, fallback: T, fn: () => T): T => {
    if (visiting.has(key)) {
      issues.add({
        severity: "error",
        code: "cycle",
        message: `circular source through ${key}`,
        subject: key,
      });
      return fallback;
    }
    visiting.add(key);
    try {
      return fn();
    } finally {
      visiting.delete(key);
    }
  };

  const table = (groupId: string): GroupTable | undefined => {
    const cached = tableMemo.get(groupId);
    if (cached) return cached;
    const group = groups.get(groupId);
    if (!group) return undefined;
    return guard(`group:${groupId}`, undefined, () => {
      const result = groupTable({
        group,
        stage: stages.get(group.stageId),
        matches: state.matches,
        resolveTeam: teamOf,
        settings: state.settings,
        overrides: state.overrides,
        ...(state.shootouts === undefined ? {} : { shootouts: state.shootouts }),
        ...(options.includeLive === undefined ? {} : { includeLive: options.includeLive }),
      });
      tableMemo.set(groupId, result);
      return result;
    });
  };

  const rowAt = (groupId: string, rank: number): StandingRow | undefined => {
    const t = table(groupId);
    if (!t?.complete) return undefined;
    const row = t.rows[rank - 1];
    return row && !row.shared ? row : undefined;
  };

  const outcome = (match: Match): { winner: string; loser: string } | undefined => {
    if (match.status !== "final" || !match.score) return undefined;
    const home = teamOf(match.home);
    const away = teamOf(match.away);
    if (home === undefined || away === undefined || home === away) return undefined;
    let diff = match.score.home - match.score.away;
    if (diff === 0 && match.penalties) diff = match.penalties.home - match.penalties.away;
    if (diff === 0) return undefined;
    return diff > 0 ? { winner: home, loser: away } : { winner: away, loser: home };
  };

  /**
   * The position-th best of all teams on `rank` in the groups of a stage. Groups can differ in
   * size, so teams compare by averages per match: points, goal difference, goals scored. Then
   * lots, if drawn. A team listed in two groups counts once.
   */
  const bestOf = (stageId: string, rank: number, position: number): string | undefined => {
    const stageGroups = state.groups.filter((g) => g.stageId === stageId);
    if (stageGroups.length === 0) return undefined;
    const candidates: StandingRow[] = [];
    const seen = new Set<string>();
    for (const g of stageGroups) {
      if (!table(g.id)?.complete) return undefined;
      if (g.entrants.length < rank) continue;
      const row = rowAt(g.id, rank);
      if (!row) return undefined;
      if (seen.has(row.teamId)) continue;
      seen.add(row.teamId);
      candidates.push(row);
    }
    const avg = (r: StandingRow): number[] => {
      const n = Math.max(r.played, 1);
      return [r.points / n, r.goalDifference / n, r.goalsFor / n];
    };
    const cmp = (a: StandingRow, b: StandingRow): number => {
      const x = avg(a);
      const y = avg(b);
      for (let i = 0; i < x.length; i++) {
        const d = (y[i] ?? 0) - (x[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    };
    const seed = state.settings.lotSeed;
    const scope = `bestOf:${stageId}:${rank}`;
    candidates.sort(
      (a, b) =>
        cmp(a, b) || (seed ? lotValue(seed, scope, a.teamId) - lotValue(seed, scope, b.teamId) : 0),
    );
    const pick = candidates[position - 1];
    if (!pick) return undefined;
    // Without a drawn seed, a tie at the asked position stays open.
    if (!seed && candidates.some((c) => c !== pick && cmp(c, pick) === 0)) return undefined;
    return pick.teamId;
  };

  const unknown = (
    code: "unknownTeam" | "unknownMatch" | "unknownGroup" | "unknownStage" | "unknownRef",
    id: string,
  ) => issues.add({ severity: "error", code, message: `unknown id ${id}`, subject: id });

  function teamOf(ref: ParticipantRef): string | undefined {
    const key = refKey(ref);
    if (teamMemo.has(key)) return teamMemo.get(key);
    const result = guard(`ref:${key}`, undefined, (): string | undefined => {
      if (!isParticipantRef(ref)) {
        unknown("unknownRef", key);
        return undefined;
      }
      switch (ref.kind) {
        case "team":
          if (!teams.has(ref.teamId)) {
            unknown("unknownTeam", ref.teamId);
            return undefined;
          }
          return ref.teamId;
        case "groupRank":
          if (!groups.has(ref.groupId)) {
            unknown("unknownGroup", ref.groupId);
            return undefined;
          }
          return rowAt(ref.groupId, ref.rank)?.teamId;
        case "matchWinner":
        case "matchLoser": {
          const match = matches.get(ref.matchId);
          if (!match) {
            unknown("unknownMatch", ref.matchId);
            return undefined;
          }
          const result = outcome(match);
          return ref.kind === "matchWinner" ? result?.winner : result?.loser;
        }
        case "bestOfRank":
          if (!stages.has(ref.stageId)) {
            unknown("unknownStage", ref.stageId);
            return undefined;
          }
          return bestOf(ref.stageId, ref.rank, ref.position);
      }
    });
    teamMemo.set(key, result);
    return result;
  }

  const label = (ref: ParticipantRef): PlaceholderLabel => {
    if (!isParticipantRef(ref)) return { key: "unknownTeam" };
    switch (ref.kind) {
      case "team":
        return { key: "unknownTeam" };
      case "groupRank":
        return {
          key: "groupRank",
          rank: ref.rank,
          groupName: groups.get(ref.groupId)?.name ?? ref.groupId,
          groupId: ref.groupId,
        };
      case "matchWinner":
      case "matchLoser":
        return { key: ref.kind, matchNumber: matches.get(ref.matchId)?.number };
      case "bestOfRank":
        return { key: "bestOfRank", rank: ref.rank, position: ref.position, stageId: ref.stageId };
    }
  };

  const participant = (ref: ParticipantRef): Participant => {
    const teamId = teamOf(ref);
    return teamId === undefined
      ? { kind: "placeholder", ref, label: label(ref) }
      : { kind: "team", teamId };
  };

  const tables: Record<string, GroupTable> = {};
  const entrants: Record<string, Participant[]> = {};
  for (const g of state.groups) {
    const t = table(g.id);
    if (t) tables[g.id] = t;
    entrants[g.id] = g.entrants.map(participant);
    for (const r of t?.rejectedOverrides ?? []) {
      issues.add({
        severity: "warning",
        code: "overrideRejected",
        message: `override of ${r.override.teamId} to rank ${r.override.rank}: ${r.reason}`,
        subject: g.id,
      });
    }
  }
  const participants: Record<string, EvaluatedMatch> = {};
  for (const m of state.matches) {
    const level =
      m.score !== null &&
      m.score.home === m.score.away &&
      (m.penalties === null || m.penalties.home === m.penalties.away);
    participants[m.id] = {
      home: participant(m.home),
      away: participant(m.away),
      needsPenalties: needsWinner(m) && m.status !== "scheduled" && level,
    };
  }
  return { tables, participants, entrants, issues: issues.items, teamOf };
}

/** Text for a placeholder, e.g. "1. Gruppe A" or "Sieger Spiel 12". */
export function formatPlaceholder(label: PlaceholderLabel, messages: Messages): string {
  const t = messages.placeholder;
  switch (label.key) {
    case "groupRank":
      return t.groupRank(label.rank, label.groupName);
    case "matchWinner":
      return t.matchWinner(label.matchNumber ?? "?");
    case "matchLoser":
      return t.matchLoser(label.matchNumber ?? "?");
    case "bestOfRank":
      return t.bestOfRank(label.position, label.rank);
    case "unknownTeam":
      return t.unknownTeam;
  }
}

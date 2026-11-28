import type {
  Group,
  Match,
  MatchStatus,
  ParticipantRef,
  RankOverride,
  Score,
  Stage,
  TiebreakCriterion,
  TiebreakShootout,
  TournamentSettings,
} from "./types";

/** A match with both teams known, as the table needs it. */
export interface TableMatch {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  score: Score | null;
  penalties: Score | null;
  status: MatchStatus;
}

export type Decider = TiebreakCriterion | "override";

/** A criterion that needs an organiser action before it can decide. */
export type PendingDecider = "shootout" | "lots";

export interface StandingRow {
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
  /** Teams that were level with this team on the first criterion (usually points). */
  tiedWith: string[];
  /** What put this team ahead of or behind the teams in `tiedWith`. Null when not tied. */
  decidedBy: Decider | null;
  /** True when no criterion and no override separates this team: the rank is shared. */
  shared: boolean;
  /**
   * The tie waits for an organiser action: a tiebreak shoot-out result or a lot draw. The UI
   * prompts for it. Null when nothing is pending.
   */
  needsDecider: PendingDecider | null;
  overrideReason?: string;
}

export interface RejectedOverride {
  override: RankOverride;
  reason: string;
}

export interface GroupTable {
  groupId: string;
  rows: StandingRow[];
  /** Every pairing of the entrants has its matches, all final with a score, all teams known. */
  complete: boolean;
  rejectedOverrides: RejectedOverride[];
}

export interface GroupStandingsInput {
  stageId: string;
  groupId: string;
  /** Teams of the group in seed order. A repeated id counts once. */
  teamIds: readonly string[];
  matches: readonly TableMatch[];
  settings: TournamentSettings;
  overrides: readonly RankOverride[];
  shootouts?: readonly TiebreakShootout[];
  /** Count live matches with their current score: a provisional table. */
  includeLive?: boolean;
}

interface Stats {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
}

const emptyStats = (): Stats => ({
  played: 0,
  won: 0,
  drawn: 0,
  lost: 0,
  goalsFor: 0,
  goalsAgainst: 0,
  points: 0,
});

function tally(
  teamIds: readonly string[],
  matches: readonly TableMatch[],
  settings: TournamentSettings,
): Map<string, Stats> {
  const stats = new Map(teamIds.map((id) => [id, emptyStats()]));
  for (const m of matches) {
    const home = stats.get(m.homeTeamId);
    const away = stats.get(m.awayTeamId);
    if (!home || !away || !m.score || m.homeTeamId === m.awayTeamId) continue;
    const { home: h, away: a } = m.score;
    home.played++;
    away.played++;
    home.goalsFor += h;
    home.goalsAgainst += a;
    away.goalsFor += a;
    away.goalsAgainst += h;
    if (h > a) {
      home.won++;
      away.lost++;
      home.points += settings.points.win;
      away.points += settings.points.loss;
    } else if (h < a) {
      away.won++;
      home.lost++;
      away.points += settings.points.win;
      home.points += settings.points.loss;
    } else {
      home.drawn++;
      away.drawn++;
      home.points += settings.points.draw;
      away.points += settings.points.draw;
    }
  }
  return stats;
}

/** Splits ids into ordered parts by a numeric key, highest first. Stable within a part. */
function partitionDesc(ids: readonly string[], key: (id: string) => number[]): string[][] {
  const sorted = [...ids].sort((x, y) => compareDesc(key(x), key(y)));
  const parts: string[][] = [];
  let prev: number[] | undefined;
  for (const id of sorted) {
    const k = key(id);
    const last = parts[parts.length - 1];
    if (last && prev && compareDesc(k, prev) === 0) last.push(id);
    else parts.push([id]);
    prev = k;
  }
  return parts;
}

function compareDesc(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** FNV-1a 32 bit. Small, stable and the same on every runtime. */
export function lotValue(seed: string, scope: string, teamId: string): number {
  let hash = 0x811c9dc5;
  for (const ch of `${seed}:${scope}:${teamId}`) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

interface Bucket {
  teamIds: string[];
  decidedBy: Decider | null;
  shared: boolean;
  needsDecider: PendingDecider | null;
}

/** Table of one group. See `rankGroup` for the rules. */
export function groupStandings(input: GroupStandingsInput): StandingRow[] {
  return rankGroup(input).rows;
}

/**
 * Table of one group, with the overrides it could not apply.
 *
 * Criteria apply in the configured order to the teams still level. After a criterion splits a
 * tie, the rest goes on with the next criterion; the list does not start again.
 * - headToHead: a mini table (points, goal difference, goals for) from the matches among
 *   exactly the tied teams. If it separates some of them, it applies again to each smaller set
 *   that is still level, before the next criterion (UEFA style).
 * - penalties: for a tied pair, the shoot-out wins in their direct group matches.
 * - shootout: a tiebreak shoot-out held after the group, recorded for exactly the tied teams.
 *   Without a record the tie stops here with `needsDecider: "shootout"`.
 * - lots: hash of the drawn seed, the group and the team. Without a seed the tie stops here
 *   with `needsDecider: "lots"`.
 * A manual override is the last stage. It only resolves a tie that is still shared: the team
 * must be in that tie and the rank inside the tie's ranks. Anything else is rejected with a
 * reason, so ranks always rise from row to row.
 */
export function rankGroup(input: GroupStandingsInput): {
  rows: StandingRow[];
  rejectedOverrides: RejectedOverride[];
} {
  const { settings, groupId } = input;
  const teamIds = [...new Set(input.teamIds)];
  const counted = input.matches.filter(
    (m) =>
      m.score !== null &&
      m.homeTeamId !== m.awayTeamId &&
      (m.status === "final" || (input.includeLive === true && m.status === "live")) &&
      teamIds.includes(m.homeTeamId) &&
      teamIds.includes(m.awayTeamId),
  );
  const stats = tally(teamIds, counted, settings);
  const stat = (id: string): Stats => stats.get(id) ?? emptyStats();

  const headToHead = (ids: readonly string[]): string[][] => {
    const among = counted.filter((m) => ids.includes(m.homeTeamId) && ids.includes(m.awayTeamId));
    const mini = tally(ids, among, settings);
    const parts = partitionDesc(ids, (id) => {
      const s = mini.get(id) ?? emptyStats();
      return [s.points, s.goalsFor - s.goalsAgainst, s.goalsFor];
    });
    if (parts.length === 1) return parts;
    return parts.flatMap((p) => (p.length > 1 ? headToHead(p) : [p]));
  };

  const penalties = (ids: readonly string[]): string[][] => {
    if (ids.length !== 2) return [[...ids]];
    const [x, y] = ids as [string, string];
    const wins = new Map([
      [x, 0],
      [y, 0],
    ]);
    for (const m of counted) {
      if (!m.penalties || m.penalties.home === m.penalties.away) continue;
      const pair = [m.homeTeamId, m.awayTeamId];
      if (!pair.includes(x) || !pair.includes(y)) continue;
      const winner = m.penalties.home > m.penalties.away ? m.homeTeamId : m.awayTeamId;
      wins.set(winner, (wins.get(winner) ?? 0) + 1);
    }
    return partitionDesc(ids, (id) => [wins.get(id) ?? 0]);
  };

  const shootoutRecord = (ids: readonly string[]): string[] | undefined => {
    const wanted = new Set(ids);
    return input.shootouts?.find(
      (s) =>
        s.groupId === groupId &&
        s.teamIds.length === wanted.size &&
        new Set(s.teamIds).size === wanted.size &&
        s.teamIds.every((t) => wanted.has(t)),
    )?.teamIds;
  };

  /** Undefined means the criterion needs an organiser action first. */
  const split = (criterion: TiebreakCriterion, ids: readonly string[]): string[][] | undefined => {
    switch (criterion) {
      case "points":
        return partitionDesc(ids, (id) => [stat(id).points]);
      case "goalDifference":
        return partitionDesc(ids, (id) => [stat(id).goalsFor - stat(id).goalsAgainst]);
      case "goalsFor":
        return partitionDesc(ids, (id) => [stat(id).goalsFor]);
      case "headToHead":
        return headToHead(ids);
      case "penalties":
        return penalties(ids);
      case "shootout":
        return shootoutRecord(ids)?.map((id) => [id]);
      case "lots": {
        const seed = settings.lotSeed;
        if (seed === undefined || seed === "") return undefined;
        return [...ids]
          .sort(
            (x, y) =>
              lotValue(seed, groupId, x) - lotValue(seed, groupId, y) ||
              (x < y ? -1 : x > y ? 1 : 0),
          )
          .map((id) => [id]);
      }
    }
  };

  const criteria = settings.tiebreakOrder;
  const separate = (ids: string[], idx: number, decidedBy: Decider | null): Bucket[] => {
    if (ids.length === 1) return [{ teamIds: ids, decidedBy, shared: false, needsDecider: null }];
    const criterion = criteria[idx];
    if (criterion === undefined) {
      return [{ teamIds: ids, decidedBy: null, shared: true, needsDecider: null }];
    }
    const parts = split(criterion, ids);
    if (parts === undefined) {
      return [
        {
          teamIds: ids,
          decidedBy: null,
          shared: true,
          needsDecider: criterion === "lots" ? "lots" : "shootout",
        },
      ];
    }
    if (parts.length === 1) return separate(ids, idx + 1, decidedBy);
    return parts.flatMap((p) => separate(p, idx + 1, criterion));
  };

  // Before the first counted match, the table keeps the seed order and nothing is decided.
  const buckets: Bucket[] =
    counted.length === 0
      ? teamIds.map((id) => ({ teamIds: [id], decidedBy: null, shared: false, needsDecider: null }))
      : separate([...teamIds], 0, null);

  const firstLevel = new Map<string, string[]>();
  if (counted.length > 0) {
    const first = criteria[0];
    const parts = (first === undefined ? undefined : split(first, teamIds)) ?? [teamIds];
    for (const part of parts) {
      for (const id of part) {
        firstLevel.set(
          id,
          part.filter((o) => o !== id),
        );
      }
    }
  }

  // Positions of each bucket: bucket i holds ranks start..start+size-1.
  const starts: number[] = [];
  buckets.reduce((pos, b) => {
    starts.push(pos);
    return pos + b.teamIds.length;
  }, 1);
  const bucketOf = new Map<string, number>();
  buckets.forEach((b, i) => {
    for (const id of b.teamIds) bucketOf.set(id, i);
  });

  const rejectedOverrides: RejectedOverride[] = [];
  const accepted = new Map<number, RankOverride[]>();
  const usedTeams = new Set<string>();
  const usedRanks = new Set<number>();
  for (const o of input.overrides) {
    if (o.groupId !== groupId || o.stageId !== input.stageId) continue;
    const reject = (reason: string): void => {
      rejectedOverrides.push({ override: o, reason });
    };
    const bi = bucketOf.get(o.teamId);
    const bucket = bi === undefined ? undefined : buckets[bi];
    const start = bi === undefined ? 0 : (starts[bi] ?? 0);
    if (bi === undefined || !bucket) reject("team is not in this group");
    else if (usedTeams.has(o.teamId)) reject("team already has an override");
    else if (!bucket.shared) reject("team is not in a shared tie; criteria already decide it");
    else if (
      !Number.isInteger(o.rank) ||
      o.rank < start ||
      o.rank >= start + bucket.teamIds.length
    ) {
      reject(`rank must be within the tied ranks ${start}-${start + bucket.teamIds.length - 1}`);
    } else if (usedRanks.has(o.rank)) reject("rank already taken by another override");
    else {
      usedTeams.add(o.teamId);
      usedRanks.add(o.rank);
      accepted.set(bi, [...(accepted.get(bi) ?? []), o]);
    }
  }
  // The teams left in a tie must keep neighbouring ranks, or the table would jump.
  for (const [bi, list] of accepted) {
    const bucket = buckets[bi] as Bucket;
    const start = starts[bi] ?? 0;
    const free = bucket.teamIds
      .map((_, i) => start + i)
      .filter((r) => !list.some((o) => o.rank === r));
    const contiguous = free.every((r, i) => i === 0 || r === (free[i - 1] ?? 0) + 1);
    if (free.length > 1 && !contiguous) {
      for (const o of list) {
        rejectedOverrides.push({
          override: o,
          reason: "the other tied teams would end on split ranks; place them too",
        });
      }
      accepted.delete(bi);
    }
  }

  const row = (
    teamId: string,
    rank: number,
    bucket: Pick<Bucket, "decidedBy" | "shared" | "needsDecider">,
  ): StandingRow => {
    const s = stat(teamId);
    const tiedWith = firstLevel.get(teamId) ?? [];
    return {
      rank,
      teamId,
      played: s.played,
      won: s.won,
      drawn: s.drawn,
      lost: s.lost,
      goalsFor: s.goalsFor,
      goalsAgainst: s.goalsAgainst,
      goalDifference: s.goalsFor - s.goalsAgainst,
      points: s.points,
      tiedWith,
      decidedBy: bucket.decidedBy === "override" || tiedWith.length > 0 ? bucket.decidedBy : null,
      shared: bucket.shared,
      needsDecider: bucket.needsDecider,
    };
  };

  const rows: StandingRow[] = [];
  buckets.forEach((bucket, bi) => {
    const start = starts[bi] ?? 1;
    const list = accepted.get(bi);
    if (!list) {
      bucket.teamIds.forEach((id, i) => {
        rows.push(row(id, bucket.shared ? start : start + i, bucket));
      });
      return;
    }
    const placed = new Map(list.map((o) => [o.rank, o]));
    const rest = bucket.teamIds.filter((id) => !list.some((o) => o.teamId === id));
    const restRanks = bucket.teamIds.map((_, i) => start + i).filter((r) => !placed.has(r));
    const restShared = rest.length > 1;
    for (let r = start; r < start + bucket.teamIds.length; r++) {
      const o = placed.get(r);
      if (o) {
        rows.push({
          ...row(o.teamId, r, { decidedBy: "override", shared: false, needsDecider: null }),
          overrideReason: o.reason,
        });
        continue;
      }
      const id = rest[restRanks.indexOf(r)] as string;
      rows.push(
        row(
          id,
          restShared ? (restRanks[0] ?? r) : r,
          restShared ? bucket : { decidedBy: "override", shared: false, needsDecider: null },
        ),
      );
    }
  });
  return { rows, rejectedOverrides };
}

/** Converts a match whose refs are known teams. Returns undefined for an open ref. */
export function toTableMatch(
  match: Match,
  resolveTeam: (ref: ParticipantRef) => string | undefined,
): TableMatch | undefined {
  const homeTeamId = resolveTeam(match.home);
  const awayTeamId = resolveTeam(match.away);
  if (homeTeamId === undefined || awayTeamId === undefined) return undefined;
  return {
    id: match.id,
    homeTeamId,
    awayTeamId,
    score: match.score,
    penalties: match.penalties,
    status: match.status,
  };
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export interface GroupTableInput {
  group: Group;
  /** Stage of the group; its `legs` sets how often each pair meets. */
  stage: Stage | undefined;
  /** All matches of the tournament or the stage. Only those of this group are used. */
  matches: readonly Match[];
  /** Team behind a ref, or undefined while it is open. */
  resolveTeam: (ref: ParticipantRef) => string | undefined;
  settings: TournamentSettings;
  overrides: readonly RankOverride[];
  shootouts?: readonly TiebreakShootout[];
  includeLive?: boolean;
}

/**
 * The one path from a group to its table. `standings` and `evaluateTournament` both use it.
 * A group is complete when all entrants are known and distinct, and every pair of entrants has
 * exactly `legs` matches between them, all final with a score. Matches against teams outside
 * the group and matches of a team against itself do not count.
 */
export function groupTable(input: GroupTableInput): GroupTable {
  const { group } = input;
  const resolved = group.entrants.map(input.resolveTeam);
  const teamIds = [...new Set(resolved.filter((t): t is string => t !== undefined))];
  const own = input.matches.filter((m) => m.groupId === group.id);
  const pairs = new Map<string, Match[]>();
  const tableMatches: TableMatch[] = [];
  for (const m of own) {
    const t = toTableMatch(m, input.resolveTeam);
    if (!t || t.homeTeamId === t.awayTeamId) continue;
    if (!teamIds.includes(t.homeTeamId) || !teamIds.includes(t.awayTeamId)) continue;
    tableMatches.push(t);
    const k = pairKey(t.homeTeamId, t.awayTeamId);
    pairs.set(k, [...(pairs.get(k) ?? []), m]);
  }
  const legs = input.stage?.legs ?? 1;
  let complete = teamIds.length === group.entrants.length;
  for (let i = 0; complete && i < teamIds.length; i++) {
    for (let j = i + 1; complete && j < teamIds.length; j++) {
      const list = pairs.get(pairKey(teamIds[i] as string, teamIds[j] as string)) ?? [];
      complete = list.length === legs && list.every((m) => m.status === "final" && m.score);
    }
  }
  const { rows, rejectedOverrides } = rankGroup({
    stageId: group.stageId,
    groupId: group.id,
    teamIds,
    matches: tableMatches,
    settings: input.settings,
    overrides: input.overrides,
    ...(input.shootouts === undefined ? {} : { shootouts: input.shootouts }),
    ...(input.includeLive === undefined ? {} : { includeLive: input.includeLive }),
  });
  return { groupId: group.id, rows, complete, rejectedOverrides };
}

/**
 * Tables for every group of a stage whose entrants are fixed teams. Later stages, whose
 * entrants come from earlier results, go through `evaluateTournament` in resolve.ts. Both use
 * `groupTable`.
 */
export function standings(
  stage: Stage,
  groups: readonly Group[],
  matches: readonly Match[],
  settings: TournamentSettings,
  overrides: readonly RankOverride[],
  options: { includeLive?: boolean; shootouts?: readonly TiebreakShootout[] } = {},
): GroupTable[] {
  return groups
    .filter((g) => g.stageId === stage.id)
    .map((group) =>
      groupTable({
        group,
        stage,
        matches,
        resolveTeam: (ref) => (ref.kind === "team" ? ref.teamId : undefined),
        settings,
        overrides,
        ...options,
      }),
    );
}

import { normalizeState } from "./normalize";
import type { Evaluation } from "./resolve";
import type { TournamentState } from "./types";

export interface FinalRankingRow {
  place: number;
  teamId: string;
  /** True when the team shares the place with others (same group rank, no match between). */
  shared: boolean;
  /**
   * `match`: a placement or knockout match decided the place. `group`: the table of a group
   * with `placesFrom`. `groupRank`: fallback from the group rank in the latest stage.
   */
  decidedBy: "match" | "group" | "groupRank";
  /** Match id or group id that decided the place. */
  source: string;
}

export interface FinalRanking {
  rows: FinalRankingRow[];
  /** Every placing match is final and every group is complete. */
  complete: boolean;
}

/**
 * Overall final standing. Places come first from final matches with `decides`, then from
 * complete groups with `placesFrom`. The other teams fill the free places: teams that went
 * further (later stage, later knockout round) come first, then the better group rank in the
 * latest group stage they played. Teams with the same group rank share a place.
 */
const isPlace = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

export function finalRanking(input: TournamentState, evaluation: Evaluation): FinalRanking {
  const state = normalizeState(input);
  const known = new Set(state.teams.map((t) => t.id));
  const fixed = new Map<string, Omit<FinalRankingRow, "teamId">>();
  const taken = new Set<number>();
  const fix = (teamId: string, row: Omit<FinalRankingRow, "teamId">): void => {
    // Only teams of the tournament get a place; validateTournament reports unknown ids.
    if (!known.has(teamId)) return;
    if (fixed.has(teamId) || (!row.shared && taken.has(row.place))) return;
    fixed.set(teamId, row);
    taken.add(row.place);
  };

  let complete = true;
  for (const m of state.matches) {
    if (!m.decides || !isPlace(m.decides.winner) || !isPlace(m.decides.loser)) continue;
    const w = evaluation.teamOf({ kind: "matchWinner", matchId: m.id });
    const l = evaluation.teamOf({ kind: "matchLoser", matchId: m.id });
    if (w === undefined || l === undefined) {
      complete = false;
      continue;
    }
    fix(w, { place: m.decides.winner, shared: false, decidedBy: "match", source: m.id });
    fix(l, { place: m.decides.loser, shared: false, decidedBy: "match", source: m.id });
  }

  for (const g of state.groups) {
    const table = evaluation.tables[g.id];
    if (!table?.complete) complete = false;
    if (!table?.complete || !isPlace(g.placesFrom)) continue;
    const from = g.placesFrom;
    table.rows.forEach((row, index) => {
      fix(row.teamId, {
        place: from + row.rank - 1,
        shared: row.shared,
        decidedBy: "group",
        source: g.id,
      });
      // A shared rank still uses one place per team.
      taken.add(from + index);
    });
  }

  const stageOrder = new Map(state.stages.map((s) => [s.id, s.order]));
  const stageKind = new Map(state.stages.map((s) => [s.id, s.kind]));
  // Depth: how far a team came, as [stage order, knockout round].
  const depth = new Map<string, [number, number]>();
  for (const m of state.matches) {
    const p = evaluation.participants[m.id];
    if (!p) continue;
    const d: [number, number] = [
      stageOrder.get(m.stageId) ?? 0,
      stageKind.get(m.stageId) === "bracket" ? m.round : 0,
    ];
    for (const side of [p.home, p.away]) {
      if (side.kind !== "team") continue;
      const cur = depth.get(side.teamId);
      if (!cur || d[0] > cur[0] || (d[0] === cur[0] && d[1] > cur[1])) {
        depth.set(side.teamId, d);
      }
    }
  }
  // Group rank in the latest group stage the team played.
  const lastRank = new Map<string, { order: number; rank: number; groupId: string }>();
  for (const g of state.groups) {
    const table = evaluation.tables[g.id];
    if (!table) continue;
    const order = stageOrder.get(g.stageId) ?? 0;
    for (const row of table.rows) {
      const cur = lastRank.get(row.teamId);
      if (!cur || order > cur.order) {
        lastRank.set(row.teamId, { order, rank: row.rank, groupId: g.id });
      }
    }
  }

  // Stored data can hold a missing round or a non-numeric stage order. NaN compares false
  // with everything, so every key part is forced to a finite number.
  const finite = (n: unknown, fallback: number): number =>
    typeof n === "number" && Number.isFinite(n) ? n : fallback;
  const key = (teamId: string): number[] => {
    const d = depth.get(teamId) ?? [-1, -1];
    return [
      -finite(d[0], 0),
      -finite(d[1], 0),
      finite(lastRank.get(teamId)?.rank, Number.MAX_SAFE_INTEGER),
    ];
  };
  const sameKey = (a: number[], b: number[]): boolean => a.every((v, i) => v === b[i]);
  const rest = [...known]
    .filter((id) => !fixed.has(id))
    .sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) {
        const d = (ka[i] ?? 0) - (kb[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    });

  const rows: FinalRankingRow[] = [...fixed].map(([teamId, r]) => ({ teamId, ...r }));
  let place = 1;
  const nextFree = (): number => {
    while (taken.has(place)) place++;
    return place;
  };
  for (let i = 0; i < rest.length;) {
    const k = key(rest[i] as string);
    // The block always holds at least the team at i, so the loop always advances.
    let j = i + 1;
    while (j < rest.length && sameKey(key(rest[j] as string), k)) j++;
    const block = rest.slice(i, j);
    const first = nextFree();
    for (const teamId of block) {
      const p = nextFree();
      taken.add(p);
      rows.push({
        place: first,
        teamId,
        shared: block.length > 1,
        decidedBy: "groupRank",
        source: lastRank.get(teamId)?.groupId ?? "",
      });
    }
    i = j;
  }
  rows.sort((a, b) => a.place - b.place || a.teamId.localeCompare(b.teamId));
  return { rows, complete };
}

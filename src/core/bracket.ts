import type { MatchSpec } from "./schedule";
import type { Group, ParticipantRef } from "./types";

const rank = (group: Group, r: number): ParticipantRef => ({
  kind: "groupRank",
  groupId: group.id,
  rank: r,
});
const winner = (matchId: string): ParticipantRef => ({ kind: "matchWinner", matchId });
const loser = (matchId: string): ParticipantRef => ({ kind: "matchLoser", matchId });

/**
 * Placement matches between two groups: rank k of A against rank k of B decides places 2k-1
 * and 2k. Ranks run from `fromRank` to the size of the smaller group. The specs come lowest
 * place first, so the final is played last. Ids: `<stageId>-p<place>`.
 */
export function placementMatches(
  stageId: string,
  groups: readonly [Group, Group],
  options: { fromRank?: number; round?: number } = {},
): MatchSpec[] {
  const [a, b] = groups;
  const last = Math.min(a.entrants.length, b.entrants.length);
  const specs: MatchSpec[] = [];
  for (let k = last; k >= (options.fromRank ?? 1); k--) {
    specs.push({
      id: `${stageId}-p${2 * k - 1}`,
      stageId,
      round: options.round ?? 1,
      home: rank(a, k),
      away: rank(b, k),
      decides: { winner: 2 * k - 1, loser: 2 * k },
    });
  }
  return specs;
}

/**
 * Semifinals cross-over (1A-2B, 1B-2A), then the match for third place and the final. With
 * `placementsBelow`, ranks 3 and lower play placement matches for places 5 and lower.
 * Ids: `<stageId>-sf1`, `-sf2`, `-third`, `-final`.
 */
export function semifinalBracket(
  stageId: string,
  groups: readonly [Group, Group],
  options: { thirdPlace?: boolean; placementsBelow?: boolean } = {},
): MatchSpec[] {
  const [a, b] = groups;
  const sf1 = `${stageId}-sf1`;
  const sf2 = `${stageId}-sf2`;
  return [
    ...(options.placementsBelow ? placementMatches(stageId, groups, { fromRank: 3 }) : []),
    { id: sf1, stageId, round: 1, home: rank(a, 1), away: rank(b, 2) },
    { id: sf2, stageId, round: 1, home: rank(b, 1), away: rank(a, 2) },
    ...finals(stageId, sf1, sf2, 2, options.thirdPlace ?? true),
  ];
}

/**
 * Quarterfinals for four groups (1A-2B, 1B-2A, 1C-2D, 1D-2C), semifinals, third place and
 * final. Teams of the same group can meet again only in the final. Losers of the
 * quarterfinals get no placement matches; the final ranking places them by group rank.
 */
export function quarterfinalBracket(
  stageId: string,
  groups: readonly [Group, Group, Group, Group],
  options: { thirdPlace?: boolean } = {},
): MatchSpec[] {
  const [a, b, c, d] = groups;
  const qf = [1, 2, 3, 4].map((i) => `${stageId}-qf${i}`) as [string, string, string, string];
  const sf1 = `${stageId}-sf1`;
  const sf2 = `${stageId}-sf2`;
  return [
    { id: qf[0], stageId, round: 1, home: rank(a, 1), away: rank(b, 2) },
    { id: qf[1], stageId, round: 1, home: rank(b, 1), away: rank(a, 2) },
    { id: qf[2], stageId, round: 1, home: rank(c, 1), away: rank(d, 2) },
    { id: qf[3], stageId, round: 1, home: rank(d, 1), away: rank(c, 2) },
    { id: sf1, stageId, round: 2, home: winner(qf[0]), away: winner(qf[2]) },
    { id: sf2, stageId, round: 2, home: winner(qf[1]), away: winner(qf[3]) },
    ...finals(stageId, sf1, sf2, 3, options.thirdPlace ?? true),
  ];
}

function finals(
  stageId: string,
  sf1: string,
  sf2: string,
  round: number,
  thirdPlace: boolean,
): MatchSpec[] {
  return [
    ...(thirdPlace
      ? [
          {
            id: `${stageId}-third`,
            stageId,
            round,
            home: loser(sf1),
            away: loser(sf2),
            decides: { winner: 3, loser: 4 },
          },
        ]
      : []),
    {
      id: `${stageId}-final`,
      stageId,
      round,
      home: winner(sf1),
      away: winner(sf2),
      decides: { winner: 1, loser: 2 },
    },
  ];
}

/** Refs for the given ranks of every group, ordered by rank, then by group: 1A, 1B, 2A, 2B. */
export function qualifiers(groups: readonly Group[], ranks: readonly number[]): ParticipantRef[] {
  return ranks.flatMap((r) => groups.filter((g) => g.entrants.length >= r).map((g) => rank(g, r)));
}

/**
 * Groups of a later stage, fed by refs from an earlier one (multi-stage, e.g. preliminary groups
 * A, B, C, then a final round). Sources are dealt in snake order so the strongest entrants
 * spread over the groups. With one group, `placesFrom` makes its table the final places.
 */
export function followUpGroups(options: {
  stageId: string;
  sources: readonly ParticipantRef[];
  names: readonly string[];
  idPrefix?: string;
  placesFrom?: number;
}): Group[] {
  const count = options.names.length;
  if (count < 1) throw new RangeError("at least one group name is needed");
  const groups: Group[] = options.names.map((name, i) => ({
    id: `${options.idPrefix ?? options.stageId}-g${i + 1}`,
    stageId: options.stageId,
    name,
    entrants: [],
  }));
  options.sources.forEach((ref, i) => {
    const row = Math.floor(i / count);
    const col = i % count;
    groups[row % 2 === 0 ? col : count - 1 - col]?.entrants.push(ref);
  });
  if (options.placesFrom !== undefined && count === 1 && groups[0]) {
    groups[0].placesFrom = options.placesFrom;
  }
  return groups;
}

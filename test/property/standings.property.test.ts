import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { groupStandings, type StandingRow, type TableMatch } from "../../src/core/standings";
import type { TiebreakCriterion } from "../../src/core/types";
import { settings } from "../core/fixtures";
import { goals, ids, pointsRule, runOptions, tiebreakOrder } from "./support";

const GROUP_ID = "A";
const MAX_MATCHES = 24;

const finalMatch = (
  index: number,
  [home, away, h, a, shootout]: [string, string, number, number, [number, number]],
): TableMatch => ({
  id: `m${index}`,
  homeTeamId: home,
  awayTeamId: away,
  score: { home: h, away: a },
  // Only a drawn match can have been decided on penalties.
  penalties: h === a ? { home: shootout[0], away: shootout[1] } : null,
  status: "final",
});

/** A group of 2 to 6 teams and any number of final results between its teams. */
const group = fc.integer({ min: 2, max: 6 }).chain((n) => {
  const teamIds = ids("T", n);
  const team = fc.constantFrom(...teamIds);
  const result = fc
    .tuple(team, team, goals, goals, fc.tuple(goals, goals))
    .filter(([home, away]) => home !== away);
  return fc.record({
    teamIds: fc.constant(teamIds),
    matches: fc
      .array(result, { maxLength: MAX_MATCHES })
      .map((list) => list.map((r, i) => finalMatch(i, r))),
    points: pointsRule,
    order: tiebreakOrder,
  });
});

type Group = typeof group extends fc.Arbitrary<infer T> ? T : never;

const table = (
  { teamIds, matches, points, order }: Group,
  overrides: { matches?: TableMatch[]; order?: TiebreakCriterion[] } = {},
): StandingRow[] =>
  groupStandings({
    stageId: "groups",
    groupId: GROUP_ID,
    teamIds,
    matches: overrides.matches ?? matches,
    settings: settings({ points, tiebreakOrder: overrides.order ?? order }),
    overrides: [],
  });

const value = (row: StandingRow, criterion: TiebreakCriterion): number => {
  switch (criterion) {
    case "points":
      return row.points;
    case "goalDifference":
      return row.goalDifference;
    case "goalsFor":
      return row.goalsFor;
    default:
      throw new Error(`no plain value for ${criterion}`);
  }
};

const hasValue = (criterion: TiebreakCriterion): boolean =>
  criterion === "points" || criterion === "goalDifference" || criterion === "goalsFor";

/** The criteria before the first one that has no value per team (head-to-head, penalties, lots). */
const valueCriteria = (order: readonly TiebreakCriterion[]): TiebreakCriterion[] => {
  const end = order.findIndex((c) => !hasValue(c));
  return order.slice(0, end === -1 ? order.length : end);
};

/** Each row beats the row below on the first criterion in which the two differ. */
function expectRankedBy(
  rows: readonly StandingRow[],
  criteria: readonly TiebreakCriterion[],
): void {
  for (let i = 1; i < rows.length; i++) {
    const above = rows[i - 1]!;
    const below = rows[i]!;
    const decisive = criteria.find((c) => value(above, c) !== value(below, c));
    if (decisive !== undefined) {
      expect(value(above, decisive)).toBeGreaterThan(value(below, decisive));
    }
  }
}

describe("group table sums", () => {
  it("gives each team the points of its own results, seen from its side", () => {
    fc.assert(
      fc.property(group, (input) => {
        const { win, draw, loss } = input.points;
        for (const row of table(input)) {
          const own = { won: 0, drawn: 0, lost: 0, points: 0 };
          for (const m of input.matches) {
            const { home, away } = m.score!;
            const mine =
              m.homeTeamId === row.teamId ? home : m.awayTeamId === row.teamId ? away : null;
            if (mine === null) continue;
            const theirs = mine === home ? away : home;
            if (home === away) {
              own.drawn++;
              own.points += draw;
            } else if (mine > theirs) {
              own.won++;
              own.points += win;
            } else {
              own.lost++;
              own.points += loss;
            }
          }
          expect({ won: row.won, drawn: row.drawn, lost: row.lost, points: row.points }).toEqual(
            own,
          );
        }
      }),
      runOptions,
    );
  });

  it("adds the points of the rows up to the points the results give", () => {
    fc.assert(
      fc.property(group, (input) => {
        const { win, draw, loss } = input.points;
        const expected = input.matches.reduce((sum, m) => {
          const { home, away } = m.score!;
          return sum + (home === away ? 2 * draw : win + loss);
        }, 0);
        expect(table(input).reduce((sum, row) => sum + row.points, 0)).toBe(expected);
      }),
      runOptions,
    );
  });

  it("balances goals: the goal differences add up to zero", () => {
    fc.assert(
      fc.property(group, (input) => {
        const rows = table(input);
        expect(rows.reduce((sum, row) => sum + row.goalDifference, 0)).toBe(0);
        expect(rows.reduce((sum, row) => sum + row.goalsFor, 0)).toBe(
          rows.reduce((sum, row) => sum + row.goalsAgainst, 0),
        );
      }),
      runOptions,
    );
  });

  it("counts for each team the finished matches it played", () => {
    fc.assert(
      fc.property(group, (input) => {
        for (const row of table(input)) {
          const own = input.matches.filter(
            (m) => m.homeTeamId === row.teamId || m.awayTeamId === row.teamId,
          );
          expect(row.played).toBe(own.length);
          expect(row.won + row.drawn + row.lost).toBe(row.played);
        }
      }),
      runOptions,
    );
  });
});

describe("group table order", () => {
  it("lists every team once, with ranks from 1 that never fall", () => {
    fc.assert(
      fc.property(group, (input) => {
        const rows = table(input);
        expect(rows.map((r) => r.teamId).sort()).toEqual([...input.teamIds].sort());
        expect(rows[0]?.rank).toBe(1);
        for (let i = 1; i < rows.length; i++) {
          expect(rows[i]!.rank).toBeGreaterThanOrEqual(rows[i - 1]!.rank);
        }
      }),
      runOptions,
    );
  });

  it("ends in a total order when lots close the criteria", () => {
    fc.assert(
      fc.property(group, (input) => {
        const rows = table(input);
        expect(rows.map((r) => r.rank)).toEqual(rows.map((_, i) => i + 1));
        expect(rows.every((r) => !r.shared)).toBe(true);
      }),
      runOptions,
    );
  });

  it("does not depend on the order in which the results were entered", () => {
    fc.assert(
      fc.property(
        group,
        fc.array(fc.nat(), { minLength: MAX_MATCHES, maxLength: MAX_MATCHES }),
        (input, keys) => {
          const shuffled = input.matches
            .map((match, i) => ({ match, key: keys[i] ?? 0 }))
            .sort((x, y) => x.key - y.key)
            .map((entry) => entry.match);
          expect(table(input, { matches: shuffled })).toEqual(table(input));
        },
      ),
      runOptions,
    );
  });

  it("applies the plain tiebreak criteria in the configured order", () => {
    fc.assert(
      fc.property(group, (input) => {
        expectRankedBy(table(input), valueCriteria(input.order));
      }),
      runOptions,
    );
  });

  it("ranks by the mini table of all teams when head-to-head comes first", () => {
    fc.assert(
      fc.property(group, (input) => {
        const rows = table(input, { order: ["headToHead", "lots"] });
        expectRankedBy(rows, ["points", "goalDifference", "goalsFor"]);
      }),
      runOptions,
    );
  });

  it("ranks the team with more shoot-out wins first when penalties come first", () => {
    const drawnMatch = fc
      .tuple(fc.boolean(), goals, fc.tuple(goals, goals))
      .filter(([, , [home, away]]) => home !== away);
    fc.assert(
      fc.property(fc.array(drawnMatch, { minLength: 1, maxLength: MAX_MATCHES }), (drawn) => {
        // Every match is a draw, so points, goal difference and goals for stay level.
        const matches = drawn.map(([swapped, score, [home, away]], i): TableMatch => {
          const [homeTeamId, awayTeamId] = swapped ? ["T2", "T1"] : ["T1", "T2"];
          return {
            id: `m${i}`,
            homeTeamId: homeTeamId!,
            awayTeamId: awayTeamId!,
            score: { home: score, away: score },
            penalties: { home, away },
            status: "final",
          };
        });
        const shootoutWins = (teamId: string): number =>
          matches.filter((m) => {
            const winner = m.penalties!.home > m.penalties!.away ? m.homeTeamId : m.awayTeamId;
            return winner === teamId;
          }).length;
        fc.pre(shootoutWins("T1") !== shootoutWins("T2"));

        const rows = groupStandings({
          stageId: "groups",
          groupId: GROUP_ID,
          teamIds: ["T1", "T2"],
          matches,
          settings: settings({ tiebreakOrder: ["penalties", "lots"] }),
          overrides: [],
        });
        const expectedFirst = shootoutWins("T1") > shootoutWins("T2") ? "T1" : "T2";
        expect(rows.map((r) => r.teamId)[0]).toBe(expectedFirst);
      }),
      runOptions,
    );
  });
});

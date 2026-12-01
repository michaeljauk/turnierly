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
  [home, away, h, a]: [string, string, number, number],
): TableMatch => ({
  id: `m${index}`,
  homeTeamId: home,
  awayTeamId: away,
  score: { home: h, away: a },
  penalties: null,
  status: "final",
});

/** A group of 2 to 6 teams and any number of final results between its teams. */
const group = fc.integer({ min: 2, max: 6 }).chain((n) => {
  const teamIds = ids("T", n);
  const team = fc.constantFrom(...teamIds);
  const result = fc.tuple(team, team, goals, goals).filter(([home, away]) => home !== away);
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

describe("group table sums", () => {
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

  it("applies the tiebreak criteria in the configured order", () => {
    fc.assert(
      fc.property(group, (input) => {
        const criteria = input.order.filter((c) => c !== "lots");
        const rows = table(input);
        for (let i = 1; i < rows.length; i++) {
          const above = rows[i - 1]!;
          const below = rows[i]!;
          const decisive = criteria.find((c) => value(above, c) !== value(below, c));
          if (decisive !== undefined) {
            expect(value(above, decisive)).toBeGreaterThan(value(below, decisive));
          }
        }
      }),
      runOptions,
    );
  });
});

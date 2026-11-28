import { describe, expect, it } from "vitest";
import { groupStandings, rankGroup, standings, type TableMatch } from "../../src/core/standings";
import type { RankOverride, TiebreakCriterion } from "../../src/core/types";
import { group, groupStage, result, settings } from "./fixtures";

const m = (
  home: string,
  h: number,
  a: number,
  away: string,
  extra: Partial<TableMatch> = {},
): TableMatch => ({
  id: `${home}-${away}`,
  homeTeamId: home,
  awayTeamId: away,
  score: { home: h, away: a },
  penalties: null,
  status: "final",
  ...extra,
});

const table = (
  teamIds: string[],
  matches: TableMatch[],
  order?: TiebreakCriterion[],
  extra: { overrides?: RankOverride[]; includeLive?: boolean; lotSeed?: string } = {},
) =>
  groupStandings({
    stageId: "groups",
    groupId: "A",
    teamIds,
    matches,
    settings: settings({
      ...(order ? { tiebreakOrder: order } : {}),
      ...(extra.lotSeed === undefined ? {} : { lotSeed: extra.lotSeed }),
    }),
    overrides: extra.overrides ?? [],
    ...(extra.includeLive === undefined ? {} : { includeLive: extra.includeLive }),
  });

const order = (rows: { teamId: string }[]): string[] => rows.map((r) => r.teamId);

describe("groupStandings", () => {
  it("counts final matches with the configured points", () => {
    const rows = groupStandings({
      stageId: "groups",
      groupId: "A",
      teamIds: ["A", "B", "C"],
      matches: [m("A", 2, 0, "B"), m("B", 1, 1, "C"), m("C", 0, 3, "A")],
      settings: settings({ points: { win: 2, draw: 1, loss: 0 } }),
      overrides: [],
    });
    expect(rows[0]).toMatchObject({
      rank: 1,
      teamId: "A",
      played: 2,
      won: 2,
      drawn: 0,
      lost: 0,
      goalsFor: 5,
      goalsAgainst: 0,
      goalDifference: 5,
      points: 4,
      tiedWith: [],
      decidedBy: null,
      shared: false,
    });
    // B and C are level on points; goal difference decides (B -2, C -3).
    expect(order(rows)).toEqual(["A", "B", "C"]);
    expect(rows[1]).toMatchObject({ points: 1, tiedWith: ["C"], decidedBy: "goalDifference" });
  });

  it("ignores scheduled matches and counts live ones only for a provisional table", () => {
    const matches = [
      m("A", 1, 0, "B"),
      m("B", 4, 0, "C", { status: "live" }),
      m("C", 0, 0, "A", { status: "scheduled", score: null }),
    ];
    expect(table(["A", "B", "C"], matches).find((r) => r.teamId === "B")?.played).toBe(1);
    const live = table(["A", "B", "C"], matches, undefined, { includeLive: true });
    expect(live.find((r) => r.teamId === "B")).toMatchObject({ played: 2, points: 3 });
  });

  it("keeps the seed order before the first match", () => {
    const rows = table(["C", "A", "B"], []);
    expect(order(rows)).toEqual(["C", "A", "B"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(rows.every((r) => r.decidedBy === null)).toBe(true);
  });

  /**
   * A, B and C beat each other in a circle: A-B 2:1, B-C 1:0, C-A 2:1. All three have 3 points
   * in the mini table. Goals in the mini table: A 3:3, B 2:2, C 2:2, so A is first on goals for.
   * B and C are still level, so head-to-head applies again to B and C alone: B won 1:0.
   * Against D, C scored most (5:0), so overall goal difference would rank C before B.
   */
  const circle = [
    m("A", 2, 1, "B"),
    m("B", 1, 0, "C"),
    m("C", 2, 1, "A"),
    m("A", 1, 0, "D"),
    m("B", 1, 0, "D"),
    m("C", 5, 0, "D"),
  ];

  it("breaks a three-way tie by head-to-head and re-applies it to the remaining pair", () => {
    const rows = table(["A", "B", "C", "D"], circle, ["points", "headToHead", "goalDifference"]);
    expect(order(rows)).toEqual(["A", "B", "C", "D"]);
    expect(rows.slice(0, 3).map((r) => r.decidedBy)).toEqual([
      "headToHead",
      "headToHead",
      "headToHead",
    ]);
    expect(rows[0]?.tiedWith).toEqual(["B", "C"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });

  it("ranks by overall goal difference first when the order says so", () => {
    const rows = table(["A", "B", "C", "D"], circle, ["points", "goalDifference", "headToHead"]);
    expect(order(rows)).toEqual(["C", "A", "B", "D"]);
    expect(rows[0]?.decidedBy).toBe("goalDifference");
    // A and B are level on goal difference (+1 each); their direct match decides.
    expect(rows.slice(1, 3).map((r) => r.decidedBy)).toEqual(["headToHead", "headToHead"]);
  });

  /** A and B are level on everything, including their 1:1. */
  const identical = [m("A", 1, 1, "B"), m("A", 1, 0, "C"), m("B", 1, 0, "C")];

  it("breaks a tie that only lots can break, reproducibly", () => {
    const criteria: TiebreakCriterion[] = [
      "points",
      "goalDifference",
      "goalsFor",
      "headToHead",
      "lots",
    ];
    const rows = table(["A", "B", "C"], identical, criteria);
    expect(rows.slice(0, 2).map((r) => r.decidedBy)).toEqual(["lots", "lots"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(table(["A", "B", "C"], identical, criteria)).toEqual(rows);

    // The seed decides the draw: some seeds put A first, others B.
    const winners = new Set(
      Array.from(
        { length: 20 },
        (_, i) => table(["A", "B", "C"], identical, criteria, { lotSeed: `seed-${i}` })[0]?.teamId,
      ),
    );
    expect(winners).toEqual(new Set(["A", "B"]));
  });

  it("shares the rank when no criterion separates", () => {
    const rows = table(["A", "B", "C"], identical, ["points", "goalDifference", "headToHead"]);
    expect(rows.slice(0, 2).map((r) => [r.rank, r.shared, r.decidedBy])).toEqual([
      [1, true, null],
      [1, true, null],
    ]);
    expect(rows[2]?.rank).toBe(3);
  });

  it("uses a recorded shoot-out between the tied pair", () => {
    const withShootout = [
      m("A", 1, 1, "B", { penalties: { home: 3, away: 4 } }),
      ...identical.slice(1),
    ];
    const rows = table(["A", "B", "C"], withShootout, ["points", "headToHead", "penalties"]);
    expect(order(rows)).toEqual(["B", "A", "C"]);
    expect(rows[0]?.decidedBy).toBe("penalties");
  });

  it("applies a manual override as the last stage, with its reason", () => {
    const overrides: RankOverride[] = [
      { stageId: "groups", groupId: "A", teamId: "B", rank: 1, reason: "Jury decision" },
    ];
    const rows = table(["A", "B", "C"], identical, ["points", "goalDifference"], { overrides });
    expect(order(rows)).toEqual(["B", "A", "C"]);
    expect(rows[0]).toMatchObject({ decidedBy: "override", overrideReason: "Jury decision" });
    expect(rows[1]).toMatchObject({ rank: 2, shared: false, decidedBy: "override" });
  });

  it("rejects overrides that do not resolve a shared tie, with a reason", () => {
    // Order without lots: A and B share rank 1, C is 3rd.
    const overrides: RankOverride[] = [
      { stageId: "groups", groupId: "A", teamId: "C", rank: 1, reason: "not tied" },
      { stageId: "groups", groupId: "A", teamId: "A", rank: 3, reason: "outside the tie" },
      { stageId: "groups", groupId: "A", teamId: "X", rank: 1, reason: "not in group" },
      { stageId: "groups", groupId: "A", teamId: "A", rank: 2, reason: "valid" },
      { stageId: "groups", groupId: "A", teamId: "B", rank: 2, reason: "rank taken" },
      { stageId: "groups", groupId: "A", teamId: "A", rank: 1, reason: "second for A" },
      { stageId: "groups", groupId: "B", teamId: "B", rank: 1, reason: "other group" },
    ];
    const { rows, rejectedOverrides } = rankGroup({
      stageId: "groups",
      groupId: "A",
      teamIds: ["A", "B", "C"],
      matches: identical,
      settings: settings({ tiebreakOrder: ["points", "goalDifference", "headToHead"] }),
      overrides,
    });
    expect(rows.map((r) => [r.teamId, r.rank, r.decidedBy])).toEqual([
      ["B", 1, "override"],
      ["A", 2, "override"],
      ["C", 3, null],
    ]);
    expect(rejectedOverrides.map((r) => [r.override.reason, r.reason])).toEqual([
      ["not tied", "team is not in a shared tie; criteria already decide it"],
      ["outside the tie", "rank must be within the tied ranks 1-2"],
      ["not in group", "team is not in this group"],
      ["rank taken", "rank already taken by another override"],
      ["second for A", "team already has an override"],
    ]);
  });

  it("rejects an override that would split the rest of a tie", () => {
    const ids = ["A", "B", "C", "D"];
    const draws = [
      m("A", 0, 0, "B"),
      m("A", 0, 0, "C"),
      m("B", 0, 0, "C"),
      m("A", 1, 0, "D"),
      m("B", 1, 0, "D"),
      m("C", 1, 0, "D"),
    ];
    const order: TiebreakCriterion[] = ["points", "goalDifference", "headToHead"];
    const middle = [{ stageId: "groups", groupId: "A", teamId: "C", rank: 2, reason: "jury" }];
    const split = rankGroup({
      stageId: "groups",
      groupId: "A",
      teamIds: ids,
      matches: draws,
      settings: settings({ tiebreakOrder: order }),
      overrides: middle,
    });
    expect(split.rows.map((r) => r.rank)).toEqual([1, 1, 1, 4]);
    expect(split.rejectedOverrides).toHaveLength(1);

    // Placing a team first leaves the other two sharing rank 2.
    const top = rankGroup({
      stageId: "groups",
      groupId: "A",
      teamIds: ids,
      matches: draws,
      settings: settings({ tiebreakOrder: order }),
      overrides: [{ ...middle[0]!, rank: 1 }],
    });
    expect(top.rows.map((r) => [r.teamId, r.rank, r.shared])).toEqual([
      ["C", 1, false],
      ["A", 2, true],
      ["B", 2, true],
      ["D", 4, false],
    ]);
  });
});

describe("standings", () => {
  it("returns one table per group and marks it complete when all matches are final", () => {
    const stage = groupStage();
    const groups = [group("A", ["A1", "A2"]), group("B", ["B1", "B2"])];
    const matches = [
      result("A", "A1", 2, 0, "A2"),
      result("B", "B1", 0, 0, "B2", { status: "live" }),
    ];
    const tables = standings(stage, groups, matches, settings(), []);
    expect(tables.map((t) => [t.groupId, t.complete])).toEqual([
      ["A", true],
      ["B", false],
    ]);
    expect(tables[0]?.rows.map((r) => r.teamId)).toEqual(["A1", "A2"]);
  });
});

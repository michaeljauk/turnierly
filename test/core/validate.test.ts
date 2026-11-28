import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../../src/core/bracket";
import type { IssueCode } from "../../src/core/issues";
import { evaluateTournament } from "../../src/core/resolve";
import { scheduleGroupStage, scheduleSpecs, stageEnd } from "../../src/core/schedule";
import { tournamentStateSchema } from "../../src/core/schema";
import { standings } from "../../src/core/standings";
import {
  DEFAULT_TIEBREAK_ORDER,
  type Group,
  type Stage,
  type TournamentState,
} from "../../src/core/types";
import { validateTournament } from "../../src/core/validate";
import { group, groupStage, play, result, settings, state, team } from "./fixtures";

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

/** Two groups of three, then semifinals right after the group stage. Valid as built. */
function planned(): TournamentState {
  const groups: [Group, Group] = [group("A", ids("A", 3)), group("B", ids("B", 3))];
  const gStage = groupStage({ fields: 2 });
  const kStage: Stage = { ...groupStage({ fields: 1 }), id: "ko", kind: "bracket", order: 2 };
  const gm = scheduleGroupStage(gStage, groups, { start: "2027-01-09T09:00" });
  const ko = scheduleSpecs(kStage, semifinalBracket("ko", groups), {
    start: stageEnd(gStage, gm) as string,
    firstNumber: gm.length + 1,
  });
  return state({
    teams: [...ids("A", 3), ...ids("B", 3)].map(team),
    stages: [gStage, kStage],
    groups,
    matches: [...gm, ...ko],
  });
}

const errors = (s: TournamentState): IssueCode[] =>
  validateTournament(s)
    .filter((i) => i.severity === "error")
    .map((i) => i.code);

describe("validateTournament", () => {
  it("finds nothing in a planned tournament, and the schema accepts it", () => {
    const s = planned();
    expect(validateTournament(s)).toEqual([]);
    expect(tournamentStateSchema.safeParse(s).success).toBe(true);
  });

  const cases: [string, IssueCode, (s: TournamentState) => void][] = [
    ["duplicate team id", "duplicateId", (s) => s.teams.push(team("A1"))],
    ["duplicate match number", "duplicateMatchNumber", (s) => (s.matches[1]!.number = 1)],
    ["empty tiebreak order", "emptyTiebreakOrder", (s) => (s.settings.tiebreakOrder = [])],
    ["unknown team in a group", "unknownTeam", (s) => s.groups[0]!.entrants.push(ref("GHOST"))],
    [
      "team listed twice in a group",
      "duplicateEntrant",
      (s) => s.groups[0]!.entrants.push(ref("A1")),
    ],
    [
      "team in two groups of one stage",
      "teamInTwoGroups",
      (s) => s.groups[1]!.entrants.push(ref("A1")),
    ],
    [
      "match in a group of another stage",
      "groupStageMismatch",
      (s) => (s.matches.find((m) => m.id.startsWith("A-"))!.stageId = "ko"),
    ],
    [
      "unknown group of a match",
      "unknownGroup",
      (s) => (s.matches.find((m) => m.groupId === "A")!.groupId = "Z"),
    ],
    [
      "team playing itself",
      "selfMatch",
      (s) => {
        const m = s.matches.find((x) => x.groupId === "A")!;
        m.away = m.home;
      },
    ],
    [
      "group match against an outsider",
      "matchTeamNotInGroup",
      (s) => (s.matches.find((x) => x.groupId === "A")!.away = ref("B1")),
    ],
    ["final without a score", "finalWithoutScore", (s) => (s.matches[0]!.status = "final")],
    ["field the stage does not have", "fieldOutOfRange", (s) => (s.matches[0]!.field = 3)],
    [
      "unknown source match",
      "unknownMatch",
      (s) => (s.matches.find((m) => m.id === "ko-final")!.home = winner("nope")),
    ],
    [
      "group rank the group does not have",
      "rankOutOfRange",
      (s) => (s.matches.find((m) => m.id === "ko-sf1")!.home = rank("A", 4)),
    ],
    [
      "two matches deciding one place",
      "duplicatePlace",
      (s) => (s.matches.find((m) => m.id === "ko-third")!.decides = { winner: 1, loser: 4 }),
    ],
    [
      "circular source",
      "cycle",
      (s) => (s.matches.find((m) => m.id === "ko-sf1")!.home = winner("ko-final")),
    ],
    [
      "group match fed by its own group",
      "cycle",
      (s) => {
        s.groups[0]!.entrants[0] = rank("A", 2);
        s.matches.find((m) => m.groupId === "A")!.home = rank("A", 2);
      },
    ],
    [
      "override for a team outside the group",
      "overrideRejected",
      (s) =>
        s.overrides.push({ stageId: "groups", groupId: "A", teamId: "B1", rank: 1, reason: "x" }),
    ],
    [
      "shoot-out naming an outsider",
      "invalidShootout",
      (s) => (s.shootouts = [{ groupId: "A", teamIds: ["A1", "B1"] }]),
    ],
  ];

  it.each(cases)("reports %s", (_, code, breakIt) => {
    const s = planned();
    expect(errors(s)).toEqual([]);
    breakIt(s);
    expect(errors(s)).toContain(code);
    expect(tournamentStateSchema.safeParse(s).success).toBe(false);
    // The public view keeps working on the broken state.
    expect(() => evaluateTournament(s)).not.toThrow();
  });

  it("reports schedule clashes as warnings, not errors", () => {
    const s = planned();
    const sf1 = s.matches.find((m) => m.id === "ko-sf1")!;
    sf1.scheduledAt = "2027-01-09T09:00";
    const issues = validateTournament(s);
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(issues.filter((i) => i.code === "scheduleConflict").length).toBeGreaterThan(0);
    expect(tournamentStateSchema.safeParse(s).success).toBe(true);
  });

  it("reports an override that resolves no tie as a warning", () => {
    const s = planned();
    for (const m of s.matches.filter((x) => x.groupId === "A")) play(s.matches, m.id, 1, 0);
    s.overrides.push({ stageId: "groups", groupId: "A", teamId: "A3", rank: 1, reason: "x" });
    const issues = validateTournament(s);
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(issues.find((i) => i.code === "overrideRejected")?.severity).toBe("warning");
  });
});

const ref = (teamId: string) => ({ kind: "team", teamId }) as const;
const winner = (matchId: string) => ({ kind: "matchWinner", matchId }) as const;
const rank = (groupId: string, r: number) => ({ kind: "groupRank", groupId, rank: r }) as const;

describe("tiebreak deciders after the group", () => {
  // A, B and C draw each other 1:1 and beat D 1:0: level on everything.
  const matches = [
    result("A", "A", 1, 1, "B"),
    result("A", "B", 1, 1, "C"),
    result("A", "C", 1, 1, "A"),
    result("A", "A", 1, 0, "D"),
    result("A", "B", 1, 0, "D"),
    result("A", "C", 1, 0, "D"),
  ];
  const s = (extra: Partial<TournamentState>): TournamentState =>
    state({
      teams: ["A", "B", "C", "D"].map(team),
      stages: [groupStage()],
      groups: [group("A", ["A", "B", "C", "D"])],
      matches,
      ...extra,
    });

  it("waits for a three-team shoot-out, then ranks by its result", () => {
    const order = settings({
      tiebreakOrder: ["points", "goalDifference", "headToHead", "shootout", "lots"],
    });
    const before = evaluateTournament(s({ settings: order }));
    expect(before.tables.A?.rows.slice(0, 3).map((r) => [r.rank, r.needsDecider])).toEqual([
      [1, "shootout"],
      [1, "shootout"],
      [1, "shootout"],
    ]);
    expect(before.teamOf(rank("A", 1))).toBeUndefined();

    // A record for a different set of teams does not apply.
    const wrong = evaluateTournament(
      s({ settings: order, shootouts: [{ groupId: "A", teamIds: ["C", "A"] }] }),
    );
    expect(wrong.tables.A?.rows[0]?.needsDecider).toBe("shootout");

    const after = evaluateTournament(
      s({ settings: order, shootouts: [{ groupId: "A", teamIds: ["C", "A", "B"] }] }),
    );
    expect(
      after.tables.A?.rows.map((r) => [r.teamId, r.rank, r.decidedBy, r.needsDecider]),
    ).toEqual([
      ["C", 1, "shootout", null],
      ["A", 2, "shootout", null],
      ["B", 3, "shootout", null],
      ["D", 4, null, null],
    ]);
    expect(after.teamOf(rank("A", 1))).toBe("C");
  });

  it("waits for the lot draw while no seed exists", () => {
    const undrawn = settings({ tiebreakOrder: ["points", "goalDifference", "lots"] });
    delete undrawn.lotSeed;
    const ev = evaluateTournament(s({ settings: undrawn }));
    expect(ev.tables.A?.rows.slice(0, 3).every((r) => r.shared && r.needsDecider === "lots")).toBe(
      true,
    );
    expect(ev.teamOf(rank("A", 1))).toBeUndefined();
    const drawn = evaluateTournament(
      s({ settings: { ...undrawn, lotSeed: "9d1e3b7a0c55f2e8a4b61d09c7e3f2a1" } }),
    );
    expect(drawn.tables.A?.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(drawn.tables.A?.rows[0]?.decidedBy).toBe("lots");
  });
});

describe("needsPenalties", () => {
  it("flags a level knockout match until a shoot-out decides it", () => {
    const s = planned();
    const sf1 = s.matches.find((m) => m.id === "ko-sf1")!;
    sf1.status = "live";
    sf1.score = { home: 1, away: 1 };
    expect(evaluateTournament(s).participants["ko-sf1"]?.needsPenalties).toBe(true);
    sf1.penalties = { home: 3, away: 3 };
    expect(evaluateTournament(s).participants["ko-sf1"]?.needsPenalties).toBe(true);
    sf1.penalties = { home: 4, away: 3 };
    expect(evaluateTournament(s).participants["ko-sf1"]?.needsPenalties).toBe(false);
    sf1.penalties = null;
    sf1.score = { home: 2, away: 1 };
    expect(evaluateTournament(s).participants["ko-sf1"]?.needsPenalties).toBe(false);
    // A level group match is fine.
    const gm = s.matches.find((m) => m.groupId === "A")!;
    gm.status = "final";
    gm.score = { home: 0, away: 0 };
    expect(evaluateTournament(s).participants[gm.id]?.needsPenalties).toBe(false);
  });
});

describe("best of rank with groups of different size", () => {
  it("compares per-match averages", () => {
    // Group A has 4 teams, B has 3. A2 has 4 points from 3 matches (1.33 per match), B2 has
    // 3 points from 2 matches (1.5 per match). Totals would pick A2, averages pick B2.
    const gA = group("A", ["A1", "A2", "A3", "A4"]);
    const gB = group("B", ["B1", "B2", "B3"]);
    const ms = [
      result("A", "A1", 1, 0, "A2"),
      result("A", "A1", 1, 0, "A3"),
      result("A", "A1", 1, 0, "A4"),
      result("A", "A2", 0, 0, "A3"),
      result("A", "A2", 1, 0, "A4"),
      result("A", "A4", 1, 0, "A3"),
      result("B", "B1", 1, 0, "B2"),
      result("B", "B2", 1, 0, "B3"),
      result("B", "B1", 1, 0, "B3"),
    ];
    const s = state({
      teams: ["A1", "A2", "A3", "A4", "B1", "B2", "B3"].map(team),
      stages: [groupStage()],
      groups: [gA, gB],
      matches: ms,
    });
    const ev = evaluateTournament(s);
    expect(ev.tables.A?.rows[1]).toMatchObject({ teamId: "A2", points: 4, played: 3 });
    expect(ev.tables.B?.rows[1]).toMatchObject({ teamId: "B2", points: 3, played: 2 });
    const best = (position: number) =>
      ev.teamOf({ kind: "bestOfRank", stageId: "groups", rank: 2, position });
    expect(best(1)).toBe("B2");
    expect(best(2)).toBe("A2");
  });
});

describe("completeness and the single table path", () => {
  it("needs both legs in a double round robin", () => {
    const stage = groupStage({ legs: 2 });
    const g = group("A", ["A1", "A2"]);
    const one = [result("A", "A1", 1, 0, "A2")];
    expect(standings(stage, [g], one, settings(), [])[0]?.complete).toBe(false);
    const both = [...one, result("A", "A2", 0, 2, "A1")];
    expect(standings(stage, [g], both, settings(), [])[0]?.complete).toBe(true);
  });

  it("gives the same rows through standings and evaluateTournament", () => {
    const s = planned();
    for (const m of s.matches.filter((x) => x.groupId)) play(s.matches, m.id, 2, 1);
    const direct = standings(s.stages[0]!, s.groups, s.matches, s.settings, []);
    const ev = evaluateTournament(s);
    expect(direct).toEqual([ev.tables.A, ev.tables.B]);
  });

  it("keeps points, goal difference, goals scored, head-to-head, lots as the default", () => {
    expect(DEFAULT_TIEBREAK_ORDER).toEqual([
      "points",
      "goalDifference",
      "goalsFor",
      "headToHead",
      "lots",
    ]);
  });
});

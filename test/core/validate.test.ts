import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../../src/core/bracket";
import type { IssueCode } from "../../src/core/issues";
import { refKey } from "../../src/core/refs";
import { evaluateTournament } from "../../src/core/resolve";
import { finalRanking } from "../../src/core/final-ranking";
import { normalizeState } from "../../src/core/normalize";
import {
  retime,
  scheduleConflicts,
  scheduleGroupStage,
  scheduleSpecs,
  stageEnd,
} from "../../src/core/schedule";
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
      "a pair meeting more often than the legs",
      "extraMatch",
      (s) => {
        const m = s.matches.find((x) => x.groupId === "A")!;
        s.matches.push({ ...m, id: "extra", number: 99, scheduledAt: "2027-01-09T15:00" });
      },
    ],
    [
      "a final knockout match level without a deciding shoot-out",
      "undecidedKnockout",
      (s) => {
        const sf1 = s.matches.find((m) => m.id === "ko-sf1")!;
        sf1.status = "final";
        sf1.score = { home: 2, away: 2 };
        sf1.penalties = { home: 4, away: 4 };
      },
    ],
    [
      "a placement match and a placing group on one place",
      "duplicatePlace",
      (s) => (s.groups[0]!.placesFrom = 3),
    ],
    ["a malformed time", "invalidTime", (s) => (s.matches[0]!.scheduledAt = "9 Uhr")],
    ["a malformed source", "unknownRef", (s) => (s.matches[0]!.home = null as never)],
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
    // The lower id wins every match: A1, A2, A3 by points. A3 on rank 1 resolves no tie.
    for (const m of s.matches.filter((x) => x.groupId === "A")) {
      const homeFirst = refKey(m.home) < refKey(m.away);
      play(s.matches, m.id, homeFirst ? 1 : 0, homeFirst ? 0 : 1);
    }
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

describe("overrides and later deciders", () => {
  // A, B and C level on everything (all 1:1, all beat D).
  const matches = [
    result("A", "A", 1, 1, "B"),
    result("A", "B", 1, 1, "C"),
    result("A", "C", 1, 1, "A"),
    result("A", "A", 1, 0, "D"),
    result("A", "B", 1, 0, "D"),
    result("A", "C", 1, 0, "D"),
  ];
  const base = (lotSeed: string | undefined, rank: number): TournamentState => {
    const st = settings({ tiebreakOrder: ["points", "goalDifference", "lots"] });
    if (lotSeed === undefined) delete st.lotSeed;
    else st.lotSeed = lotSeed;
    return state({
      settings: st,
      teams: ["A", "B", "C", "D"].map(team),
      stages: [groupStage()],
      groups: [group("A", ["A", "B", "C", "D"])],
      matches,
      overrides: [{ stageId: "groups", groupId: "A", teamId: "C", rank, reason: "jury" }],
    });
  };
  const ranks = (s: TournamentState) =>
    evaluateTournament(s).tables.A?.rows.map((r) => [r.teamId, r.rank, r.needsDecider]);

  it("keeps the overridden team when the seed arrives, and draws the rest", () => {
    const before = ranks(base(undefined, 1));
    expect(before).toEqual([
      ["C", 1, null],
      ["A", 2, "lots"],
      ["B", 2, "lots"],
      ["D", 4, null],
    ]);
    for (let i = 0; i < 10; i++) {
      const after = evaluateTournament(base(`seed-${i}-0123456789abcdef`, 1));
      const rows = after.tables.A?.rows ?? [];
      expect(rows[0]).toMatchObject({ teamId: "C", rank: 1, decidedBy: "override" });
      expect(rows.slice(1, 3).map((r) => [r.rank, r.decidedBy, r.needsDecider])).toEqual([
        [2, "lots", null],
        [3, "lots", null],
      ]);
    }
  });

  it("does not freeze a tie when its override is rejected", () => {
    // Rank 2 would split A and B onto ranks 1 and 3: rejected, so lots decide all three.
    const ev = evaluateTournament(base("seed-0-0123456789abcdef", 2));
    expect(ev.tables.A?.rejectedOverrides).toHaveLength(1);
    expect(ev.tables.A?.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(ev.tables.A?.rows.slice(0, 3).every((r) => r.decidedBy === "lots")).toBe(true);
  });
});

describe("robust input", () => {
  it("does not report winner and loser of one match as overlapping", () => {
    const s = planned();
    const third = s.matches.find((m) => m.id === "ko-third")!;
    const final = s.matches.find((m) => m.id === "ko-final")!;
    third.scheduledAt = final.scheduledAt;
    third.field = 2;
    const conflicts = scheduleConflicts({
      stages: [s.stages[0]!, { ...s.stages[1]!, fields: 2 }],
      matches: s.matches,
    });
    expect(conflicts.filter((c) => c.kind === "participantOverlap")).toEqual([]);
  });

  it("refuses a stage without fields in retime", () => {
    const s = planned();
    expect(() =>
      retime({ ...s.stages[1]!, fields: 0 }, s.matches.slice(-2), "2027-01-09T12:00"),
    ).toThrow(RangeError);
  });

  it("fills missing collections of an old state", () => {
    const old = { settings: { points: { win: 3, draw: 1, loss: 0 } } } as never;
    const n = normalizeState(old);
    expect(n.settings.tiebreakOrder).toEqual(DEFAULT_TIEBREAK_ORDER);
    expect([n.teams, n.stages, n.groups, n.matches, n.overrides, n.shootouts]).toEqual([
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
    expect(() => validateTournament(old)).not.toThrow();
    expect(() => finalRanking(old, evaluateTournament(old))).not.toThrow();
  });
});

import { describe, expect, it } from "vitest";
import { evaluateTournament } from "../../src/core/resolve";
import { retime, scheduleConflicts } from "../../src/core/schedule";
import { tournamentStateSchema } from "../../src/core/schema";
import type { Match, Stage, TournamentState } from "../../src/core/types";
import { validateTournament } from "../../src/core/validate";
import { group, groupStage, ref, result, settings, state, team } from "./fixtures";

const errors = (s: TournamentState) => validateTournament(s).filter((i) => i.severity === "error");

const ko = (id: string, extra: Partial<Match> = {}): Match => ({
  id,
  number: 900 + id.length,
  stageId: "ko",
  field: 1,
  round: 1,
  scheduledAt: "2027-01-09T12:00",
  home: { kind: "groupRank", groupId: "A", rank: 1 },
  away: { kind: "groupRank", groupId: "A", rank: 2 },
  score: null,
  penalties: null,
  status: "scheduled",
  ...extra,
});
const koStage: Stage = { ...groupStage(), id: "ko", kind: "bracket", order: 2 };

describe("review2: evaluateTournament never throws", () => {
  it("old state without overrides", () => {
    const s = state({ teams: [team("A"), team("B")], stages: [groupStage()] });
    s.groups = [group("A", ["A", "B"])];
    s.matches = [result("A", "A", 1, 0, "B")];
    delete (s as Partial<TournamentState>).overrides;
    expect(() => evaluateTournament(s)).not.toThrow();
  });

  it("old state with a null ref", () => {
    const s = state({ teams: [team("A")], stages: [groupStage()] });
    s.matches = [{ ...result("A", "A", 1, 0, "A"), groupId: undefined, home: null as never }];
    expect(() => evaluateTournament(s)).not.toThrow();
  });
});

describe("review2: validate misses states that evaluate wrong", () => {
  it("a pair that meets twice in a single-leg group blocks the group forever", () => {
    const s = state({
      teams: [team("A"), team("B")],
      stages: [groupStage()],
      groups: [group("A", ["A", "B"])],
      matches: [result("A", "A", 1, 0, "B"), result("A", "B", 0, 2, "A")],
    });
    // Control: with one match the rank resolves.
    const one = { ...s, matches: s.matches.slice(0, 1) };
    expect(evaluateTournament(one).teamOf({ kind: "groupRank", groupId: "A", rank: 1 })).toBe("A");
    // Everything is final, A won both, but 1. Gruppe A never resolves.
    const ev = evaluateTournament(s);
    const resolved = ev.teamOf({ kind: "groupRank", groupId: "A", rank: 1 });
    expect(errors(s).length > 0 || resolved === "A").toBe(true);
  });

  it("a final knockout match that is level without penalties is accepted", () => {
    const s = state({
      teams: [team("A"), team("B")],
      stages: [groupStage(), koStage],
      groups: [group("A", ["A", "B"])],
      matches: [
        result("A", "A", 1, 0, "B"),
        ko("final", {
          score: { home: 1, away: 1 },
          status: "final",
          decides: { winner: 1, loser: 2 },
        }),
      ],
    });
    expect(errors(s).length).toBeGreaterThan(0);
  });

  it("a group placesFrom range and a placement match decide the same place", () => {
    const s = state({
      teams: [team("A"), team("B")],
      stages: [groupStage(), koStage],
      groups: [{ ...group("A", ["A", "B"]), placesFrom: 1 }],
      matches: [result("A", "A", 1, 0, "B"), ko("final", { decides: { winner: 1, loser: 2 } })],
    });
    expect(errors(s).some((i) => i.code === "duplicatePlace")).toBe(true);
  });
});

describe("review2: overrides on a pending decider", () => {
  it("an override accepted while lots wait flips when the seed is drawn", () => {
    const base = (lotSeed?: string): TournamentState =>
      state({
        settings: settings({ tiebreakOrder: ["points", "lots"], ...(lotSeed ? { lotSeed } : {}) }),
        teams: [team("A"), team("B")],
        stages: [groupStage()],
        groups: [group("A", ["A", "B"])],
        matches: [result("A", "A", 0, 0, "B")],
        overrides: [{ stageId: "groups", groupId: "A", teamId: "B", rank: 1, reason: "jury" }],
      });
    const noSeed = { ...base(), settings: { ...base().settings } };
    delete noSeed.settings.lotSeed;
    const before = evaluateTournament(noSeed).teamOf({ kind: "groupRank", groupId: "A", rank: 1 });
    expect(before).toBe("B"); // override accepted, "1. Gruppe A" = B
    // Find a seed under which lots put A first; the override is then rejected.
    let after: string | undefined = "B";
    for (let i = 0; i < 50 && after === "B"; i++) {
      after = evaluateTournament(base(`seed-${i}-0123456789abcdef`)).teamOf({
        kind: "groupRank",
        groupId: "A",
        rank: 1,
      });
    }
    // Expected: a placeholder that already resolved does not change team because a seed arrived.
    expect(after).toBe("B");
  });
});

describe("review2: schedule conflicts", () => {
  it("retime with context reports a dependent match outside the reorder", () => {
    const stage = groupStage();
    const groupMatches = [
      result("A", "A", 0, 0, "B", {
        scheduledAt: "2027-01-09T09:00",
        status: "scheduled",
        score: null,
      }),
    ];
    const final = ko("final", { scheduledAt: "2027-01-09T10:00" });
    // Move the group stage to 11:00; the final at 10:00 now starts before its source ends.
    const { conflicts } = retime(stage, groupMatches, "2027-01-09T11:00", {
      stages: [stage, koStage],
      matches: [...groupMatches, final],
    });
    const direct = scheduleConflicts({
      stages: [stage, koStage],
      matches: [{ ...groupMatches[0]!, scheduledAt: "2027-01-09T11:00" }, final],
    });
    expect(direct.some((c) => c.kind === "sourceNotFinished")).toBe(true); // control
    expect(conflicts.some((c) => c.kind === "sourceNotFinished" && c.matchId === "final")).toBe(
      true,
    );
  });

  it("a winner ref overlaps a match of a team that plays the source", () => {
    const m1 = ko("m1", { home: ref("A"), away: ref("B"), scheduledAt: "2027-01-09T09:00" });
    const p = ko("p", {
      home: { kind: "matchWinner", matchId: "m1" },
      away: ref("C"),
      scheduledAt: "2027-01-09T09:30",
    });
    const q = ko("q", {
      home: ref("A"),
      away: ref("D"),
      field: 2,
      scheduledAt: "2027-01-09T09:30",
    });
    const conflicts = scheduleConflicts({
      stages: [{ ...koStage, fields: 2 }],
      matches: [m1, p, q],
    });
    expect(conflicts.some((c) => c.kind === "participantOverlap")).toBe(true);
  });
});

describe("review2: schema boundary", () => {
  it("parse never throws for a malformed time", () => {
    const s = state({ teams: [team("A"), team("B")], stages: [groupStage()] });
    s.matches = [{ ...result("A", "A", 1, 0, "B"), groupId: undefined, scheduledAt: "bad" }];
    expect(() => tournamentStateSchema.safeParse(s)).not.toThrow();
    expect(() => validateTournament(s)).not.toThrow();
  });

  it("parse never throws for a group without entrants", () => {
    const s = state({ teams: [team("A")], stages: [groupStage()] });
    s.groups = [{ ...group("A", []), entrants: null as never }];
    expect(() => tournamentStateSchema.safeParse(s)).not.toThrow();
  });
});

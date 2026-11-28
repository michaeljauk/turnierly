import { describe, expect, it } from "vitest";
import { finalRanking } from "../../src/core/final-ranking";
import { evaluateTournament } from "../../src/core/resolve";
import { retime, scheduleConflicts } from "../../src/core/schedule";
import { tournamentStateSchema } from "../../src/core/schema";
import { addMinutes } from "../../src/core/time";
import type { Match, Stage, TournamentState } from "../../src/core/types";
import { validateTournament } from "../../src/core/validate";
import { group, groupStage, ref, result, settings, state, team } from "./fixtures";

const errors = (s: TournamentState) => validateTournament(s).filter((i) => i.severity === "error");
const koStage: Stage = { ...groupStage(), id: "ko", kind: "bracket", order: 2 };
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
const twoTeams = (): TournamentState =>
  state({
    teams: [team("A"), team("B")],
    stages: [groupStage()],
    groups: [group("A", ["A", "B"])],
    matches: [result("A", "A", 1, 1, "B")],
  });

describe("review3: never throws on stored data", () => {
  it("a match stored without the penalties field (older version)", () => {
    const s = twoTeams();
    delete (s.matches[0] as Partial<Match>).penalties;
    expect(() => evaluateTournament(s)).not.toThrow();
    expect(() => validateTournament(s)).not.toThrow();
  });

  it("a match stored without the score field", () => {
    const s = twoTeams();
    delete (s.matches[0] as Partial<Match>).score;
    expect(() => evaluateTournament(s)).not.toThrow();
  });

  it("a shoot-out record without a team list", () => {
    const s = { ...twoTeams(), settings: settings({ tiebreakOrder: ["points", "shootout"] }) };
    s.shootouts = [{ groupId: "A" } as never];
    expect(() => evaluateTournament(s)).not.toThrow();
    expect(() => validateTournament(s)).not.toThrow();
  });

  it("finalRanking with numeric team ids", () => {
    const s = state({ teams: [{ id: 1, name: "x" } as never, { id: 2, name: "y" } as never] });
    expect(() => finalRanking(s, evaluateTournament(s))).not.toThrow();
  });

  // This hung before the fix: the block loop in finalRanking never advanced when a sort key
  // was NaN (sameKey(NaN, NaN) is false, so j stayed at i). Trigger: a bracket match without
  // `round`, or a stage whose `order` is not a number.
  it("finalRanking with a bracket match stored without round", () => {
    const s = state({ teams: [team("A"), team("B")], stages: [koStage] });
    s.matches = [ko("m", { home: ref("A"), away: ref("B") })];
    delete (s.matches[0] as Partial<Match>).round;
    expect(() => finalRanking(s, evaluateTournament(s))).not.toThrow();
  });

  it("scheduleConflicts on raw input", () => {
    expect(() => scheduleConflicts(null as never)).not.toThrow();
    expect(() => scheduleConflicts({ stages: [], matches: [null] } as never)).not.toThrow();
  });

  it("parse of a long winner chain (10k matches) does not overflow the stack", () => {
    const matches = Array.from({ length: 10_000 }, (_, i) =>
      ko(`m${i}`, {
        number: i + 1,
        round: i + 1,
        scheduledAt: addMinutes("2027-01-09T09:00", i * 10),
        home: i === 0 ? ref("A") : { kind: "matchWinner", matchId: `m${i - 1}` },
        away: ref("B"),
      }),
    );
    const s = state({ teams: [team("A"), team("B")], stages: [koStage], matches });
    expect(() => tournamentStateSchema.safeParse(s)).not.toThrow();
  }, 60_000);
});

// Fix round 3 chose to report these states instead of resolving them (items 7 and 8): the
// reviewer's scenarios stay, the assertions check the report. The original assertions (no
// error, and "1. Gruppe A" resolving or three distinct entrants) cannot both hold together
// with that decision; see the fix notes.
describe("review3: states that never complete are reported", () => {
  it("a group with a missing pairing never completes", () => {
    const s = state({
      teams: [team("A"), team("B"), team("C")],
      stages: [groupStage(), koStage],
      groups: [group("A", ["A", "B", "C"])],
      // B-C was deleted; every match that exists is final.
      matches: [
        result("A", "A", 1, 0, "B"),
        result("A", "A", 1, 0, "C"),
        ko("f", { decides: { winner: 1, loser: 2 } }),
      ],
    });
    s.matches[2] = { ...s.matches[2]!, score: { home: 1, away: 0 }, status: "final" };
    expect(errors(s)).toEqual([]);
    const missing = validateTournament(s).filter((i) => i.code === "missingMatch");
    expect(missing.map((i) => [i.severity, i.subject])).toEqual([["warning", "A"]]);
    expect(missing[0]?.message).toContain("team:B|team:C");
    const ev = evaluateTournament(s);
    expect(ev.teamOf({ kind: "groupRank", groupId: "A", rank: 1 })).toBeUndefined();
  });

  it("a follow-up group whose refs resolve to one team never completes", () => {
    const s = state({
      teams: ["A", "B", "C", "D"].map(team),
      stages: [groupStage(), { ...groupStage(), id: "fin", order: 2 }],
      groups: [
        group("A", ["A", "B"]),
        group("B", ["C", "D"]),
        {
          id: "F",
          stageId: "fin",
          name: "Finalrunde",
          entrants: [
            { kind: "groupRank", groupId: "A", rank: 1 },
            { kind: "groupRank", groupId: "B", rank: 1 },
            { kind: "bestOfRank", stageId: "groups", rank: 1, position: 1 },
          ],
          placesFrom: 1,
        },
      ],
      matches: [result("A", "A", 3, 0, "B"), result("B", "C", 1, 0, "D")],
    });
    // 1A (3:0 win) is also the best first, so the final round would have two distinct teams
    // for three slots and could never be complete.
    expect(errors(s).map((i) => i.code)).toContain("overlappingSources");
    expect(tournamentStateSchema.safeParse(s).success).toBe(false);
  });
});

describe("review3: retime with context", () => {
  it("uses the passed stage's match length, not the stale one in context", () => {
    const oldStage = groupStage({ matchMinutes: 10 });
    const newStage = groupStage({ matchMinutes: 20 });
    const m = result("A", "A", 0, 0, "B", { status: "scheduled", score: null });
    const other = ko("o", { home: ref("C"), away: ref("D"), scheduledAt: "2027-01-09T09:15" });
    const ctx = { stages: [oldStage, koStage], matches: [m, other] };
    const { matches, conflicts } = retime(newStage, [m], "2027-01-09T09:00", ctx);
    const full = scheduleConflicts({ stages: [newStage, koStage], matches: [...matches, other] });
    expect(full.some((c) => c.kind === "fieldOverlap")).toBe(true); // control
    expect(conflicts.some((c) => c.kind === "fieldOverlap")).toBe(true);
  });

  it("reports a participant overlap of a dependent match", () => {
    const stage = groupStage();
    const x1 = result("A", "A", 0, 0, "B", { status: "scheduled", score: null });
    const k1 = ko("k1", {
      home: { kind: "matchWinner", matchId: x1.id },
      away: ref("D"),
      scheduledAt: "2027-01-09T12:00",
    });
    const k2 = ko("k2", {
      home: ref("D"),
      away: ref("E"),
      field: 2,
      scheduledAt: "2027-01-09T12:00",
    });
    const ks = { ...koStage, fields: 2 };
    const { matches, conflicts } = retime(stage, [x1], "2027-01-09T09:00", {
      stages: [stage, ks],
      matches: [x1, k1, k2],
    });
    const full = scheduleConflicts({ stages: [stage, ks], matches: [...matches, k1, k2] });
    const overlap = (c: { kind: string; matchId: string; detail: string }) =>
      c.kind === "participantOverlap" && [c.matchId, c.detail].includes("k1");
    expect(full.some(overlap)).toBe(true); // control
    expect(conflicts.some(overlap)).toBe(true);
  });
});

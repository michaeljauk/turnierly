import { describe, expect, it } from "vitest";
import { finalRanking } from "../../src/core/final-ranking";
import { normalizeState } from "../../src/core/normalize";
import { evaluateTournament } from "../../src/core/resolve";
import { scheduleConflicts } from "../../src/core/schedule";
import { tournamentStateSchema } from "../../src/core/schema";
import { addMinutes } from "../../src/core/time";
import type { Match, Stage, TournamentState } from "../../src/core/types";
import { validateTournament } from "../../src/core/validate";
import { group, groupStage, ref, result, state, team } from "./fixtures";

const koStage: Stage = { ...groupStage(), id: "ko", kind: "bracket", order: 2 };

/** A chain m0 -> m1 -> ... where each match takes the winner of the one before. */
function chain(n: number, final: boolean): TournamentState {
  const matches: Match[] = Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    number: i + 1,
    stageId: "ko",
    field: 1,
    round: i + 1,
    scheduledAt: addMinutes("2027-01-09T09:00", i * 14),
    home: i === 0 ? ref("A") : { kind: "matchWinner", matchId: `m${i - 1}` },
    away: ref(i % 2 === 0 ? "B" : "C"),
    score: final ? { home: 1, away: 0 } : null,
    penalties: null,
    status: final ? "final" : "scheduled",
  }));
  return state({ teams: ["A", "B", "C"].map(team), stages: [koStage], matches });
}

describe("size caps and long chains", () => {
  it("rejects more matches than the cap at the shape, before any cross check", () => {
    expect(tournamentStateSchema.safeParse(chain(1001, false)).success).toBe(false);
  });

  it("handles a chain at the cap without stack overflow", () => {
    const s = chain(1000, true);
    const started = Date.now();
    expect(tournamentStateSchema.safeParse(s).success).toBe(true);
    const ev = evaluateTournament(s);
    expect(ev.teamOf({ kind: "matchWinner", matchId: "m999" })).toBe("A");
    expect(scheduleConflicts(s)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);
});

describe("normalizeState", () => {
  it("stringifies numeric ids everywhere, so refs still match", () => {
    const raw = {
      teams: [
        { id: 1, name: "FC Example" },
        { id: 2, name: "SV Sample" },
      ],
      stages: [groupStage()],
      groups: [
        {
          id: "A",
          stageId: "groups",
          name: "Gruppe A",
          entrants: [
            { kind: "team", teamId: 1 },
            { kind: "team", teamId: 2 },
          ],
        },
      ],
      matches: [
        {
          ...result("A", "1", 2, 0, "2"),
          home: { kind: "team", teamId: 1 },
          away: { kind: "team", teamId: 2 },
        },
      ],
    } as never as TournamentState;
    const n = normalizeState(raw);
    expect(n.teams.map((t) => t.id)).toEqual(["1", "2"]);
    expect(n.groups[0]?.entrants).toEqual([ref("1"), ref("2")]);
    const ev = evaluateTournament(raw);
    expect(ev.teamOf({ kind: "groupRank", groupId: "A", rank: 1 })).toBe("1");
    expect(finalRanking(raw, ev).rows.map((r) => r.teamId)).toEqual(["1", "2"]);
  });

  it("drops entities without an id and shoot-outs without a team list, fills score fields", () => {
    const m = result("A", "A", 1, 0, "B") as Partial<Match>;
    delete m.score;
    delete m.penalties;
    const n = normalizeState({
      teams: [{ name: "no id" }, team("A")],
      matches: [m, null],
      shootouts: [{ groupId: "A" }, { groupId: "A", teamIds: ["A", "B"] }],
    } as never);
    expect(n.teams.map((t) => t.id)).toEqual(["A"]);
    expect(n.matches.map((x) => [x.score, x.penalties])).toEqual([[null, null]]);
    expect(n.shootouts).toEqual([{ groupId: "A", teamIds: ["A", "B"] }]);
  });

  it("gives scheduleConflicts an empty answer for empty or broken input", () => {
    expect(scheduleConflicts(null as never)).toEqual([]);
    expect(scheduleConflicts({ stages: null, matches: [null, 3] } as never)).toEqual([]);
  });
});

describe("validation of incomplete plans", () => {
  it("warns about a group without matches", () => {
    const s = state({
      teams: ["A", "B"].map(team),
      stages: [groupStage()],
      groups: [group("A", ["A", "B"])],
    });
    const issues = validateTournament(s);
    expect(issues.map((i) => [i.severity, i.code, i.message])).toEqual([
      ["warning", "missingMatch", "Gruppe A has no matches yet"],
    ]);
  });

  it("rejects a knockout fed by the best first and a group winner of the same stage", () => {
    const s = state({
      teams: ["A", "B", "C", "D"].map(team),
      stages: [groupStage(), koStage],
      groups: [group("A", ["A", "B"]), group("B", ["C", "D"])],
      matches: [
        result("A", "A", 1, 0, "B"),
        result("B", "C", 1, 0, "D"),
        {
          ...result("A", "A", 0, 0, "B", { status: "scheduled", score: null }),
          id: "sf",
          stageId: "ko",
          groupId: undefined as never,
          scheduledAt: "2027-01-09T12:00",
          home: { kind: "groupRank", groupId: "A", rank: 1 },
          away: { kind: "bestOfRank", stageId: "groups", rank: 1, position: 1 },
        },
      ],
    });
    delete (s.matches[2] as Partial<Match>).groupId;
    expect(
      validateTournament(s)
        .filter((i) => i.severity === "error")
        .map((i) => i.code),
    ).toEqual(["overlappingSources"]);
  });
});

describe("finalRanking on stored data with gaps", () => {
  it("treats a missing knockout round as round 0, so equal teams still share a place", () => {
    const s = state({
      teams: ["A1", "A2", "B1", "B2"].map(team),
      stages: [groupStage(), koStage],
      groups: [group("A", ["A1", "A2"]), group("B", ["B1", "B2"])],
      matches: [
        result("A", "A1", 1, 0, "A2"),
        result("B", "B1", 1, 0, "B2"),
        {
          ...result("A", "A1", 1, 0, "B1"),
          id: "friendly",
          stageId: "ko",
          scheduledAt: "2027-01-09T12:00",
        },
      ],
    });
    delete (s.matches[2] as Partial<Match>).groupId;
    delete (s.matches[2] as Partial<Match>).round;
    const rows = finalRanking(s, evaluateTournament(s)).rows;
    expect(rows.map((r) => [r.place, r.teamId, r.shared])).toEqual([
      [1, "A1", true],
      [1, "B1", true],
      [3, "A2", true],
      [3, "B2", true],
    ]);
  });
});

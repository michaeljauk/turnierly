import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../src/core/bracket";
import { scheduleGroupStage, scheduleSpecs } from "../src/core/schedule";
import type { Stage, TournamentState } from "../src/core/types";
import {
  applyResultCommand,
  CommandError,
  commandSchema,
  dependentMatches,
  replaceStageMatches,
} from "../src/room/commands";
import { group, groupStage, settings, state, team } from "./core/fixtures";

const finals: Stage = {
  id: "finals",
  kind: "bracket",
  order: 2,
  matchMinutes: 12,
  pauseMinutes: 2,
  fields: 1,
};

function cup(): TournamentState {
  const stage = groupStage({ fields: 2 });
  const groups = [group("A", ["a1", "a2", "a3"]), group("B", ["b1", "b2", "b3"])];
  const groupMatches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
  const ko = scheduleSpecs(finals, semifinalBracket("finals", [groups[0], groups[1]] as never), {
    start: "2027-01-09T11:00",
    firstNumber: groupMatches.length + 1,
  });
  return state({
    settings: settings(),
    teams: ["a1", "a2", "a3", "b1", "b2", "b3"].map(team),
    stages: [stage, finals],
    groups,
    matches: [...groupMatches, ...ko],
  });
}

describe("command schemas", () => {
  it("separate result commands from organiser commands by type", () => {
    expect(
      commandSchema.safeParse({ type: "goal", matchId: "m", side: "home", delta: 1 }).success,
    ).toBe(true);
    expect(
      commandSchema.safeParse({ type: "goal", matchId: "m", side: "home", delta: 2 }).success,
    ).toBe(false);
    // Organiser commands need the version the organiser saw.
    expect(commandSchema.safeParse({ type: "drawLots" }).success).toBe(false);
  });
});

describe("dependentMatches", () => {
  it("follows group ranks into the bracket and winners into the final", () => {
    const s = cup();
    const groupMatch = s.matches.find((m) => m.groupId === "A") as { id: string };
    const ids = dependentMatches(s, groupMatch.id)
      .map((m) => m.id)
      .sort();
    expect(ids).toEqual(["finals-final", "finals-sf1", "finals-sf2", "finals-third"]);
    expect(
      dependentMatches(s, "finals-sf1")
        .map((m) => m.id)
        .sort(),
    ).toEqual(["finals-final", "finals-third"]);
    expect(dependentMatches(s, "finals-final")).toEqual([]);
  });
});

describe("replaceStageMatches", () => {
  it("numbers every match again in play order while nothing has started", () => {
    const s = cup();
    const replanned = s.matches.filter((m) => m.groupId === "A").slice(0, 2);
    const numbers = replaceStageMatches(s, "groups", replanned).map((m) => [m.id, m.number]);
    expect(numbers.map(([, n]) => n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(numbers.slice(2).map(([id]) => id)).toEqual([
      "finals-sf1",
      "finals-sf2",
      "finals-third",
      "finals-final",
    ]);
  });

  it("keeps numbers once a match has started and continues after the highest", () => {
    const s = cup();
    const started = {
      ...s,
      matches: s.matches.map((m, i) => (i === 0 ? { ...m, status: "live" as const } : m)),
    };
    const ko = started.matches.filter((m) => m.stageId === "finals");
    const result = replaceStageMatches(started, "finals", ko);
    expect(result.filter((m) => m.stageId === "groups").map((m) => m.number)).toEqual(
      started.matches.filter((m) => m.stageId === "groups").map((m) => m.number),
    );
    expect(result.filter((m) => m.stageId === "finals").map((m) => m.number)).toEqual([
      7, 8, 9, 10,
    ]);
  });
});

describe("result commands", () => {
  it("refuse goals outside 0 to 99 and goals of a match that is not live", () => {
    const s = cup();
    const id = (s.matches[0] as { id: string }).id;
    expect(() =>
      applyResultCommand(s, { type: "goal", matchId: id, side: "home", delta: 1 }),
    ).toThrow(CommandError);
    const live = applyResultCommand(s, { type: "startMatch", matchId: id }).state;
    expect(() =>
      applyResultCommand(live, { type: "goal", matchId: id, side: "home", delta: -1 }),
    ).toThrow(/between 0 and 99/);
    const one = applyResultCommand(live, { type: "goal", matchId: id, side: "away", delta: 1 });
    expect(one.state.matches[0]?.score).toEqual({ home: 0, away: 1 });
    expect(one.before).toEqual({ status: "live", score: { home: 0, away: 0 }, penalties: null });
  });

  it("drop penalties when a corrected score is no longer level", () => {
    const s = cup();
    const id = "finals-sf1";
    const m = s.matches.find((x) => x.id === id);
    const level: TournamentState = {
      ...s,
      matches: s.matches.map((x) =>
        x.id === id
          ? { ...x, status: "live", score: { home: 1, away: 1 }, penalties: { home: 3, away: 2 } }
          : x,
      ),
    };
    expect(m).toBeDefined();
    const next = applyResultCommand(level, {
      type: "setScore",
      matchId: id,
      score: { home: 2, away: 1 },
      expectedVersion: 0,
    });
    expect(next.state.matches.find((x) => x.id === id)?.penalties).toBeNull();
  });
});

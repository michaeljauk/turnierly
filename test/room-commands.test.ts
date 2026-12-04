import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../src/core/bracket";
import { scheduleGroupStage, scheduleSpecs } from "../src/core/schedule";
import type { Stage, TournamentState } from "../src/core/types";
import {
  applyResultCommand,
  applyUndo,
  CommandError,
  commandSchema,
  dependentMatches,
  replaceStageMatches,
} from "../src/room/commands";
import { group, groupStage, settings, state, team } from "./core/fixtures";

/** The room's clock as a wall-clock time of the tournament. */
const NOW = "2027-01-09T09:03";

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
      applyResultCommand(s, { type: "goal", matchId: id, side: "home", delta: 1 }, NOW),
    ).toThrow(CommandError);
    const live = applyResultCommand(s, { type: "startMatch", matchId: id }, NOW).state;
    expect(() =>
      applyResultCommand(live, { type: "goal", matchId: id, side: "home", delta: -1 }, NOW),
    ).toThrow(/between 0 and 99/);
    const one = applyResultCommand(
      live,
      { type: "goal", matchId: id, side: "away", delta: 1 },
      NOW,
    );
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
    const next = applyResultCommand(
      level,
      {
        type: "setScore",
        matchId: id,
        score: { home: 2, away: 1 },
        expectedVersion: 0,
      },
      NOW,
    );
    expect(next.state.matches.find((x) => x.id === id)?.penalties).toBeNull();
  });
});

describe("recorded kick-off and final whistle", () => {
  const LATER = "2027-01-09T09:14";
  const start = (s: TournamentState, id: string) =>
    applyResultCommand(s, { type: "startMatch", matchId: id }, NOW);
  const matchOf = (s: TournamentState, id: string) => s.matches.find((m) => m.id === id);

  it("stores the room's clock at Anpfiff and at Abpfiff", () => {
    const s = cup();
    const id = (s.matches[0] as { id: string }).id;
    const live = start(s, id);
    expect(matchOf(live.state, id)).toMatchObject({ status: "live", startedAt: NOW });
    expect(matchOf(live.state, id)?.finishedAt).toBeUndefined();
    const final = applyResultCommand(live.state, { type: "finishMatch", matchId: id }, LATER);
    expect(matchOf(final.state, id)).toMatchObject({
      status: "final",
      startedAt: NOW,
      finishedAt: LATER,
    });
  });

  it("records nothing without a clock, and keeps the first kick-off on a second Anpfiff", () => {
    const s = cup();
    const id = (s.matches[0] as { id: string }).id;
    const live = applyResultCommand(s, { type: "startMatch", matchId: id }, null);
    expect(matchOf(live.state, id)?.status).toBe("live");
    expect(matchOf(live.state, id)?.startedAt).toBeUndefined();
    const again = applyResultCommand(
      start(s, id).state,
      { type: "startMatch", matchId: id },
      LATER,
    );
    expect(again.changed).toBe(false);
    expect(matchOf(again.state, id)?.startedAt).toBe(NOW);
  });

  it("takes the kick-off back with an undone Anpfiff, the whistle with an undone Abpfiff", () => {
    const s = cup();
    const id = (s.matches[0] as { id: string }).id;
    const live = start(s, id);
    const final = applyResultCommand(live.state, { type: "finishMatch", matchId: id }, LATER);
    const reopened = applyUndo(final.state, id, {
      before: live.after as never,
      after: final.after as never,
    });
    expect(matchOf(reopened.state, id)).toMatchObject({ status: "live", startedAt: NOW });
    expect(matchOf(reopened.state, id)?.finishedAt).toBeUndefined();
    const back = applyUndo(reopened.state, id, {
      before: live.before as never,
      after: live.after as never,
    });
    expect(matchOf(back.state, id)?.status).toBe("scheduled");
    expect(matchOf(back.state, id)?.startedAt).toBeUndefined();
    expect(matchOf(back.state, id)?.finishedAt).toBeUndefined();
  });

  it("keeps both times when an undo only takes back a corrected score", () => {
    const s = cup();
    const id = (s.matches[0] as { id: string }).id;
    const live = start(s, id);
    const final = applyResultCommand(live.state, { type: "finishMatch", matchId: id }, LATER);
    const corrected = applyResultCommand(
      final.state,
      { type: "setScore", matchId: id, score: { home: 3, away: 0 }, expectedVersion: 0 },
      LATER,
    );
    const undone = applyUndo(corrected.state, id, {
      before: corrected.before as never,
      after: corrected.after as never,
    });
    expect(matchOf(undone.state, id)).toMatchObject({
      status: "final",
      startedAt: NOW,
      finishedAt: LATER,
    });
  });
});

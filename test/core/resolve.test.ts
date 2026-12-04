import { describe, expect, it } from "vitest";
import { followUpGroups, qualifiers, semifinalBracket } from "../../src/core/bracket";
import { finalRanking } from "../../src/core/final-ranking";
import { evaluateTournament, formatPlaceholder, type Participant } from "../../src/core/resolve";
import { scheduleGroupStage, scheduleSpecs } from "../../src/core/schedule";
import { validateTournament } from "../../src/core/validate";
import type { Group, Match, Stage, TournamentState } from "../../src/core/types";
import { messagesFor } from "../../src/i18n";
import { group, groupStage, play, state, team } from "./fixtures";

const de = messagesFor("de");
const en = messagesFor("en");

const text = (p: Participant | undefined, locale = de): string =>
  p === undefined ? "?" : p.kind === "team" ? p.teamId : formatPlaceholder(p.label, locale);

/**
 * Plays every open match of a stage: the team that comes first in `strength` wins 2:0.
 * Refs resolve before each match, so later rounds see the winners of earlier ones.
 */
function playStage(s: TournamentState, stageId: string, strength: string[]): void {
  for (const m of s.matches.filter((x) => x.stageId === stageId)) {
    const p = evaluateTournament(s).participants[m.id];
    if (p?.home.kind !== "team" || p.away.kind !== "team") throw new Error(`open: ${m.id}`);
    const homeWins = strength.indexOf(p.home.teamId) < strength.indexOf(p.away.teamId);
    play(s.matches, m.id, homeWins ? 2 : 0, homeWins ? 0 : 2);
  }
}

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

function twoGroupsWithSemis(): { s: TournamentState; groups: [Group, Group] } {
  const groups: [Group, Group] = [group("A", ids("A", 3)), group("B", ids("B", 3))];
  const gStage = groupStage({ fields: 2 });
  const kStage: Stage = { ...groupStage({ fields: 1 }), id: "finals", kind: "bracket", order: 2 };
  const groupMatches = scheduleGroupStage(gStage, groups, { start: "2027-01-09T09:00" });
  const bracket = scheduleSpecs(kStage, semifinalBracket("finals", groups), {
    start: "2027-01-09T10:00",
    firstNumber: groupMatches.length + 1,
  });
  const s = state({
    teams: [...ids("A", 3), ...ids("B", 3)].map(team),
    stages: [gStage, kStage],
    groups,
    matches: [...groupMatches, ...bracket],
  });
  return { s, groups };
}

describe("evaluateTournament", () => {
  it("shows placeholders until the source is decided", () => {
    const { s } = twoGroupsWithSemis();
    const ev = evaluateTournament(s);
    const sf1 = s.matches.find((m) => m.id === "finals-sf1") as Match;
    expect(text(ev.participants["finals-sf1"]?.home)).toBe("1. Gruppe A");
    expect(text(ev.participants["finals-sf1"]?.away)).toBe("2. Gruppe B");
    expect(text(ev.participants["finals-sf1"]?.home, en)).toBe("1st Gruppe A");
    expect(text(ev.participants["finals-final"]?.home)).toBe(`Sieger Spiel ${sf1.number}`);
    expect(text(ev.participants["finals-third"]?.home)).toBe(`Verlierer Spiel ${sf1.number}`);
    expect(text(ev.participants["finals-final"]?.home, en)).toBe(`Winner match ${sf1.number}`);
  });

  it("keeps a group rank open until every match of the group is final", () => {
    const { s } = twoGroupsWithSemis();
    const aMatches = s.matches.filter((m) => m.groupId === "A");
    play(s.matches, aMatches[0]?.id ?? "", 3, 0);
    expect(evaluateTournament(s).participants["finals-sf1"]?.home.kind).toBe("placeholder");
  });

  it("feeds the winner of a semifinal decided on penalties into the final", () => {
    const { s } = twoGroupsWithSemis();
    playStage(s, "groups", [...ids("A", 3), ...ids("B", 3)]);
    let ev = evaluateTournament(s);
    expect(text(ev.participants["finals-sf1"]?.home)).toBe("A1");
    expect(text(ev.participants["finals-sf1"]?.away)).toBe("B2");
    expect(text(ev.participants["finals-sf2"]?.home)).toBe("B1");
    expect(text(ev.participants["finals-sf2"]?.away)).toBe("A2");

    // A1 against B2 ends 2:2, B2 wins the shoot-out 5:4.
    play(s.matches, "finals-sf1", 2, 2, { home: 4, away: 5 });
    play(s.matches, "finals-sf2", 1, 0);
    ev = evaluateTournament(s);
    expect(text(ev.participants["finals-final"]?.home)).toBe("B2");
    expect(text(ev.participants["finals-final"]?.away)).toBe("B1");
    expect(text(ev.participants["finals-third"]?.home)).toBe("A1");
    expect(text(ev.participants["finals-third"]?.away)).toBe("A2");

    // A level final without a shoot-out has no winner yet.
    play(s.matches, "finals-final", 0, 0);
    expect(evaluateTournament(s).teamOf({ kind: "matchWinner", matchId: "finals-final" })).toBe(
      undefined,
    );
    play(s.matches, "finals-final", 0, 0, { home: 3, away: 2 });
    play(s.matches, "finals-third", 1, 3);
    ev = evaluateTournament(s);
    const ranking = finalRanking(s, ev);
    expect(ranking.complete).toBe(true);
    expect(ranking.rows.map((r) => [r.place, r.teamId, r.decidedBy, r.shared])).toEqual([
      [1, "B2", "match", false],
      [2, "B1", "match", false],
      [3, "A2", "match", false],
      [4, "A1", "match", false],
      [5, "A3", "groupRank", true],
      [5, "B3", "groupRank", true],
    ]);
  });

  it("runs a multi-stage plan: preliminary groups A, B, C, then a final round", () => {
    const prelim = groupStage({ fields: 2 });
    const final: Stage = groupStage({ id: "final-round", order: 2, fields: 2 });
    const groups = ["A", "B", "C"].map((g) => group(g, ids(g, 4)));
    const finalGroups = followUpGroups({
      stageId: "final-round",
      sources: qualifiers(groups, [1, 2]),
      names: ["Finalrunde"],
      placesFrom: 1,
    });
    const prelimMatches = scheduleGroupStage(prelim, groups, { start: "2027-01-09T18:00" });
    const finalMatches = scheduleGroupStage(final, finalGroups, {
      start: "2027-01-09T20:00",
      firstNumber: prelimMatches.length + 1,
    });
    const s = state({
      teams: ["A", "B", "C"].flatMap((g) => ids(g, 4)).map(team),
      stages: [prelim, final],
      groups: [...groups, ...finalGroups],
      matches: [...prelimMatches, ...finalMatches],
    });
    expect(finalMatches).toHaveLength(15);

    let ev = evaluateTournament(s);
    expect(ev.entrants["final-round-g1"]?.map((p) => text(p))).toEqual([
      "1. Gruppe A",
      "1. Gruppe B",
      "1. Gruppe C",
      "2. Gruppe A",
      "2. Gruppe B",
      "2. Gruppe C",
    ]);

    // Seed order is strength order, so rank k of each group is team k.
    const strength = ["B1", "A1", "C2", "C1", "A2", "B2", "A3", "B3", "C3", "A4", "B4", "C4"];
    playStage(s, "groups", strength);
    ev = evaluateTournament(s);
    expect(ev.entrants["final-round-g1"]?.map((p) => text(p))).toEqual([
      "A1",
      "B1",
      "C2",
      "A2",
      "B2",
      "C1",
    ]);
    expect(ev.tables["final-round-g1"]?.complete).toBe(false);

    playStage(s, "final-round", strength);
    ev = evaluateTournament(s);
    const ranking = finalRanking(s, ev);
    expect(ranking.complete).toBe(true);
    expect(ranking.rows.map((r) => [r.place, r.teamId, r.decidedBy])).toEqual([
      [1, "B1", "group"],
      [2, "A1", "group"],
      [3, "C2", "group"],
      [4, "C1", "group"],
      [5, "A2", "group"],
      [6, "B2", "group"],
      [7, "A3", "groupRank"],
      [7, "B3", "groupRank"],
      [7, "C3", "groupRank"],
      [10, "A4", "groupRank"],
      [10, "B4", "groupRank"],
      [10, "C4", "groupRank"],
    ]);
  });

  it("resolves the best second-placed team over all groups", () => {
    const stage = groupStage({ fields: 3 });
    const groups = ["A", "B", "C"].map((g) => group(g, ids(g, 3)));
    const matches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    const teams = ["A", "B", "C"].flatMap((g) => ids(g, 3)).map(team);
    const s = state({ teams, stages: [stage], groups, matches });
    const best = { kind: "bestOfRank", stageId: "groups", rank: 2, position: 1 } as const;
    expect(evaluateTournament(s).teamOf(best)).toBe(undefined);

    // Every favourite wins 2:0, except that B2 beats B3 by 5:0.
    playStage(s, "groups", ["A1", "B1", "C1", "A2", "B2", "C2", "A3", "B3", "C3"]);
    const b23 = s.matches.find(
      (m) =>
        m.groupId === "B" && [m.home, m.away].every((r) => r.kind === "team" && r.teamId !== "B1"),
    ) as Match;
    const b2Home = b23.home.kind === "team" && b23.home.teamId === "B2";
    play(s.matches, b23.id, b2Home ? 5 : 0, b2Home ? 0 : 5);
    expect(evaluateTournament(s).teamOf(best)).toBe("B2");
    expect(evaluateTournament(s).teamOf({ ...best, position: 3 })).toBeDefined();
    expect(
      text({
        kind: "placeholder",
        ref: best,
        label: { key: "bestOfRank", rank: 2, position: 1, stageId: best.stageId },
      }),
    ).toBe("1. Bester der 2. Plätze");
  });

  it("survives a circular source: placeholders and an issue instead of a throw", () => {
    const base = {
      stageId: "finals",
      field: 1,
      round: 1,
      scheduledAt: "2027-01-09T09:00",
      score: { home: 1, away: 0 },
      penalties: null,
      status: "final",
    } as const;
    const s = state({
      teams: [team("A"), team("B")],
      matches: [
        {
          ...base,
          id: "m1",
          number: 1,
          home: { kind: "matchWinner", matchId: "m2" },
          away: { kind: "team", teamId: "A" },
        },
        {
          ...base,
          id: "m2",
          number: 2,
          home: { kind: "matchWinner", matchId: "m1" },
          away: { kind: "team", teamId: "B" },
        },
      ],
    });
    const ev = evaluateTournament(s);
    expect(ev.participants.m1?.home.kind).toBe("placeholder");
    expect(ev.participants.m2?.home.kind).toBe("placeholder");
    expect(ev.issues.some((i) => i.code === "cycle")).toBe(true);
    expect(
      validateTournament(s)
        .filter((i) => i.code === "cycle")
        .map((i) => i.message),
    ).toEqual(["circular source: match:m1 -> match:m2 -> match:m1"]);
  });
});

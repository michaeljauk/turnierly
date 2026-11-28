import { describe, expect, it } from "vitest";
import {
  followUpGroups,
  placementMatches,
  quarterfinalBracket,
  qualifiers,
  semifinalBracket,
} from "../../src/core/bracket";
import { finalRanking } from "../../src/core/final-ranking";
import { evaluateTournament, formatPlaceholder } from "../../src/core/resolve";
import { refKey } from "../../src/core/refs";
import { scheduleGroupStage, scheduleSpecs } from "../../src/core/schedule";
import type { Group, ParticipantRef, Stage } from "../../src/core/types";
import { messagesFor } from "../../src/i18n";
import { group, groupStage, play, state, team } from "./fixtures";

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const short = (ref: ParticipantRef): string =>
  ref.kind === "groupRank"
    ? `${ref.rank}${ref.groupId}`
    : ref.kind === "matchWinner"
      ? `W(${ref.matchId})`
      : ref.kind === "matchLoser"
        ? `L(${ref.matchId})`
        : refKey(ref);

describe("placementMatches", () => {
  it("pairs equal ranks, lowest places first, the final last", () => {
    const specs = placementMatches("finals", [group("A", ids("A", 5)), group("B", ids("B", 4))]);
    expect(specs.map((s) => [s.id, short(s.home), short(s.away), s.decides])).toEqual([
      ["finals-p7", "4A", "4B", { winner: 7, loser: 8 }],
      ["finals-p5", "3A", "3B", { winner: 5, loser: 6 }],
      ["finals-p3", "2A", "2B", { winner: 3, loser: 4 }],
      ["finals-p1", "1A", "1B", { winner: 1, loser: 2 }],
    ]);
  });
});

describe("semifinalBracket", () => {
  it("crosses the semifinals and adds third place and final", () => {
    const specs = semifinalBracket("finals", [group("A", ids("A", 4)), group("B", ids("B", 4))]);
    expect(specs.map((s) => [s.id, s.round, short(s.home), short(s.away)])).toEqual([
      ["finals-sf1", 1, "1A", "2B"],
      ["finals-sf2", 1, "1B", "2A"],
      ["finals-third", 2, "L(finals-sf1)", "L(finals-sf2)"],
      ["finals-final", 2, "W(finals-sf1)", "W(finals-sf2)"],
    ]);
  });

  it("can drop the third place match and add placements below", () => {
    const specs = semifinalBracket("finals", [group("A", ids("A", 4)), group("B", ids("B", 4))], {
      thirdPlace: false,
      placementsBelow: true,
    });
    expect(specs.map((s) => s.id)).toEqual([
      "finals-p7",
      "finals-p5",
      "finals-sf1",
      "finals-sf2",
      "finals-final",
    ]);
  });
});

describe("quarterfinalBracket", () => {
  const groups = ["A", "B", "C", "D"].map((g) => group(g, ids(g, 4))) as [
    Group,
    Group,
    Group,
    Group,
  ];

  it("keeps teams of one group apart until the final", () => {
    const specs = quarterfinalBracket("ko", groups);
    expect(specs.map((s) => `${short(s.home)}-${short(s.away)}`).slice(0, 6)).toEqual([
      "1A-2B",
      "1B-2A",
      "1C-2D",
      "1D-2C",
      "W(ko-qf1)-W(ko-qf3)",
      "W(ko-qf2)-W(ko-qf4)",
    ]);
    // Half 1 holds qf1 and qf3, half 2 holds qf2 and qf4: 1A and 2A are in different halves.
    const half1 = ["ko-qf1", "ko-qf3"].flatMap((id) => {
      const s = specs.find((x) => x.id === id);
      return s ? [short(s.home), short(s.away)] : [];
    });
    for (const g of ["A", "B", "C", "D"]) {
      expect(half1.filter((x) => x.endsWith(g))).toHaveLength(1);
    }
  });

  it("places the quarterfinal losers by group rank in the final ranking", () => {
    const gStage = groupStage({ fields: 4 });
    const kStage: Stage = { ...groupStage({ fields: 2 }), id: "ko", kind: "bracket", order: 2 };
    const groupMatches = scheduleGroupStage(gStage, groups, { start: "2027-01-09T09:00" });
    const ko = scheduleSpecs(kStage, quarterfinalBracket("ko", groups), {
      start: "2027-01-09T11:00",
      firstNumber: groupMatches.length + 1,
    });
    const s = state({
      teams: ["A", "B", "C", "D"].flatMap((g) => ids(g, 4)).map(team),
      stages: [gStage, kStage],
      groups,
      matches: [...groupMatches, ...ko],
    });
    // Home always wins 1:0, so the group order is fixed by the schedule; read it back.
    for (const m of s.matches) {
      if (m.stageId !== "groups") continue;
      play(s.matches, m.id, 1, 0);
    }
    for (const id of ["ko-qf1", "ko-qf2", "ko-qf3", "ko-qf4", "ko-sf1", "ko-sf2"]) {
      play(s.matches, id, 1, 0);
    }
    play(s.matches, "ko-third", 0, 1);
    play(s.matches, "ko-final", 2, 1);
    const ev = evaluateTournament(s);
    const ranking = finalRanking(s, ev);
    expect(ranking.complete).toBe(true);
    const places = ranking.rows.map((r) => r.place);
    expect(places.slice(0, 4)).toEqual([1, 2, 3, 4]);
    // Four quarterfinal losers share 5th: they went further than the teams out in the groups.
    expect(places.slice(4, 8)).toEqual([5, 5, 5, 5]);
    const qfLosers = ["ko-qf1", "ko-qf2", "ko-qf3", "ko-qf4"].map((id) =>
      ev.teamOf({ kind: "matchLoser", matchId: id }),
    );
    expect(new Set(ranking.rows.slice(4, 8).map((r) => r.teamId))).toEqual(new Set(qfLosers));
    expect(places.slice(8)).toEqual([9, 9, 9, 9, 13, 13, 13, 13]);
  });
});

describe("followUpGroups", () => {
  it("deals qualifiers into groups in snake order", () => {
    const groups = ["A", "B", "C"].map((g) => group(g, ids(g, 4)));
    const next = followUpGroups({
      stageId: "round2",
      sources: qualifiers(groups, [1, 2]),
      names: ["Gruppe X", "Gruppe Y"],
    });
    expect(next.map((g) => [g.id, g.name, g.entrants.map(short)])).toEqual([
      ["round2-g1", "Gruppe X", ["1A", "2A", "2B"]],
      ["round2-g2", "Gruppe Y", ["1B", "1C", "2C"]],
    ]);
    expect(next.every((g) => g.placesFrom === undefined)).toBe(true);
  });

  it("skips groups too small for a rank", () => {
    const groups = [group("A", ids("A", 4)), group("B", ids("B", 3))];
    expect(qualifiers(groups, [4]).map(short)).toEqual(["4A"]);
  });

  it("labels the final round entrants in German", () => {
    const groups = [group("A", ids("A", 3))];
    const [round] = followUpGroups({
      stageId: "final",
      sources: qualifiers(groups, [1]),
      names: ["Finalrunde"],
      placesFrom: 1,
    });
    const s = state({ groups: [...groups, round as Group] });
    const entrant = evaluateTournament(s).entrants[round?.id ?? ""]?.[0];
    expect(
      entrant?.kind === "placeholder" && formatPlaceholder(entrant.label, messagesFor("de")),
    ).toBe("1. Gruppe A");
  });
});

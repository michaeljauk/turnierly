import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../../src/core/bracket";
import { finalRanking } from "../../src/core/final-ranking";
import { evaluateTournament } from "../../src/core/resolve";
import {
  packSlots,
  retime,
  roundRobin,
  scheduleGroupStage,
  scheduleSpecs,
  stageEnd,
} from "../../src/core/schedule";
import { groupStandings, type TableMatch } from "../../src/core/standings";
import type { Group, Match, RankOverride, Stage, TiebreakCriterion } from "../../src/core/types";
import { group, groupStage, play, result, settings, state, team } from "./fixtures";

const m = (
  home: string,
  h: number,
  a: number,
  away: string,
  extra: Partial<TableMatch> = {},
): TableMatch => ({
  id: `${home}-${away}-${h}${a}`,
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
  order: TiebreakCriterion[] = ["points", "goalDifference", "goalsFor", "headToHead"],
  overrides: RankOverride[] = [],
) =>
  groupStandings({
    stageId: "groups",
    groupId: "A",
    teamIds,
    matches,
    settings: settings({ tiebreakOrder: order }),
    overrides,
  });

const ranks = (rows: { teamId: string; rank: number }[]) =>
  rows.map((r) => `${r.teamId}:${r.rank}`);
const ov = (teamId: string, rank: number): RankOverride => ({
  stageId: "groups",
  groupId: "A",
  teamId,
  rank,
  reason: "jury",
});

describe("review: standings breaks", () => {
  it("override inside a shared tie keeps ranks in row order", () => {
    // A, B, C draw everything 0:0 and D loses all: A, B, C share rank 1, D is 4th.
    const ms = [
      m("A", 0, 0, "B"),
      m("B", 0, 0, "C"),
      m("C", 0, 0, "A"),
      m("A", 1, 0, "D"),
      m("B", 1, 0, "D"),
      m("C", 1, 0, "D"),
    ];
    const rows = table(
      ["A", "B", "C", "D"],
      ms,
      ["points", "goalDifference", "goalsFor", "headToHead"],
      [ov("D", 2)],
    );
    const rankSeq = rows.map((r) => r.rank);
    expect(rankSeq).toEqual([...rankSeq].sort((x, y) => x - y));
  });

  it("a team listed twice in a group appears once", () => {
    const rows = table(["A", "B", "A"], [m("A", 1, 0, "B")]);
    expect(rows.map((r) => r.teamId)).toEqual(["A", "B"]);
  });

  it("a match of a team against itself is not counted", () => {
    const rows = table(["A", "B"], [m("A", 2, 1, "A"), m("A", 0, 0, "B")]);
    expect(rows.find((r) => r.teamId === "A")?.played).toBe(1);
  });
});

describe("review: standings holds", () => {
  it("circular head-to-head falls through to lots", () => {
    const rows = table(
      ["A", "B", "C"],
      [m("A", 1, 0, "B"), m("B", 1, 0, "C"), m("C", 1, 0, "A")],
      ["points", "headToHead", "goalDifference", "lots"],
    );
    expect(rows.every((r) => r.decidedBy === "lots")).toBe(true);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("head-to-head before goal difference vs after gives different orders", () => {
    // A and B on 6 points. A beat B 1:0 but B has the better overall goal difference.
    const ms = [
      m("A", 1, 0, "B"),
      m("A", 1, 0, "C"),
      m("B", 9, 0, "C"),
      m("B", 9, 0, "D"),
      m("D", 1, 0, "A"),
      m("C", 0, 0, "D"),
    ];
    const h2hFirst = table(["A", "B", "C", "D"], ms, ["points", "headToHead", "goalDifference"]);
    const gdFirst = table(["A", "B", "C", "D"], ms, ["points", "goalDifference", "headToHead"]);
    expect(h2hFirst[0]?.teamId).toBe("A");
    expect(gdFirst[0]?.teamId).toBe("B");
  });

  it("four-way tie of draws only is shared without lots", () => {
    const ids = ["A", "B", "C", "D"];
    const ms = roundRobin(ids)
      .flat()
      .map(([h, a]) => m(h, 1, 1, a));
    const rows = table(ids, ms);
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 1, 1]);
  });

  it("head-to-head among teams that have not met does not separate", () => {
    const rows = table(
      ["A", "B", "C"],
      [m("A", 1, 0, "C"), m("B", 1, 0, "C")],
      ["points", "headToHead"],
    );
    expect(rows.slice(0, 2).every((r) => r.shared)).toBe(true);
  });

  it("double round robin counts both legs in the mini table", () => {
    const rows = table(
      ["A", "B"],
      [m("A", 1, 0, "B"), m("B", 2, 0, "A")],
      ["points", "headToHead"],
    );
    expect(rows[0]?.teamId).toBe("B");
  });

  it("live and scheduled matches with a score do not count", () => {
    const rows = table(
      ["A", "B"],
      [m("A", 5, 0, "B", { status: "live" }), m("B", 1, 0, "A", { status: "scheduled" })],
    );
    expect(rows.every((r) => r.played === 0)).toBe(true);
  });
});

const twoTeamGroupState = (matches: Match[], entrants = ["A1", "A2", "A3"]) =>
  state({
    teams: entrants.map(team),
    stages: [groupStage()],
    groups: [group("A", entrants)],
    matches,
  });

describe("review: resolution breaks", () => {
  it("a final match without a score does not complete the group", () => {
    const ms = [
      result("A", "A1", 1, 0, "A2"),
      result("A", "A2", 1, 0, "A3"),
      result("A", "A1", 0, 0, "A3", { score: null }),
    ];
    const ev = evaluateTournament(twoTeamGroupState(ms));
    expect(ev.tables.A?.complete).toBe(false);
    expect(ev.teamOf({ kind: "groupRank", groupId: "A", rank: 1 })).toBeUndefined();
  });

  it("a group missing a pairing is not complete", () => {
    // Only one of three pairings exists; A3 never played.
    const ev = evaluateTournament(twoTeamGroupState([result("A", "A1", 1, 0, "A2")]));
    expect(ev.tables.A?.complete).toBe(false);
  });

  it("a match against a team outside the group does not complete the group", () => {
    const ev = evaluateTournament(twoTeamGroupState([result("A", "A1", 9, 0, "X")], ["A1", "A2"]));
    expect(ev.tables.A?.complete).toBe(false);
  });

  it("best-of-rank never returns the same team twice", () => {
    // T is in both groups (schema allows it) and is 3rd in each.
    const gA = group("A", ["A1", "A2", "T"]);
    const gB = group("B", ["B1", "B2", "T"]);
    const ms = [
      result("A", "A1", 1, 0, "A2"),
      result("A", "A1", 1, 0, "T"),
      result("A", "A2", 1, 0, "T"),
      result("B", "B1", 1, 0, "B2"),
      result("B", "B1", 1, 0, "T"),
      result("B", "B2", 1, 0, "T"),
    ];
    const ev = evaluateTournament(
      state({
        teams: ["A1", "A2", "B1", "B2", "T"].map(team),
        stages: [groupStage()],
        groups: [gA, gB],
        matches: ms,
      }),
    );
    const first = ev.teamOf({ kind: "bestOfRank", stageId: "groups", rank: 3, position: 1 });
    const second = ev.teamOf({ kind: "bestOfRank", stageId: "groups", rank: 3, position: 2 });
    expect(first).not.toBe(second);
  });
});

describe("review: resolution holds", () => {
  it("knockout draw without penalties or with level penalties resolves nobody", () => {
    const ko: Match = {
      ...result("A", "A1", 1, 1, "A2"),
      id: "ko",
      groupId: undefined as never,
      stageId: "ko",
    };
    delete (ko as Partial<Match>).groupId;
    const s = state({ teams: ["A1", "A2"].map(team), matches: [ko] });
    expect(evaluateTournament(s).teamOf({ kind: "matchWinner", matchId: "ko" })).toBeUndefined();
    ko.penalties = { home: 4, away: 4 };
    expect(evaluateTournament(s).teamOf({ kind: "matchWinner", matchId: "ko" })).toBeUndefined();
    ko.status = "live";
    ko.penalties = { home: 5, away: 4 };
    expect(evaluateTournament(s).teamOf({ kind: "matchWinner", matchId: "ko" })).toBeUndefined();
  });

  it("unknown match and group refs stay placeholders", () => {
    const ev = evaluateTournament(state({}));
    expect(ev.teamOf({ kind: "matchWinner", matchId: "nope" })).toBeUndefined();
    expect(ev.teamOf({ kind: "groupRank", groupId: "nope", rank: 1 })).toBeUndefined();
  });
});

describe("review: final ranking breaks", () => {
  it("lists only known teams, each once", () => {
    // The final names a team id that is not in state.teams.
    const fin: Match = {
      ...result("A", "A1", 2, 0, "GHOST"),
      id: "final",
      stageId: "ko",
      decides: { winner: 1, loser: 2 },
    };
    delete (fin as Partial<Match>).groupId;
    const s = state({ teams: ["A1", "A2"].map(team), matches: [fin] });
    const fr = finalRanking(s, evaluateTournament(s));
    expect(fr.rows.map((r) => r.teamId).sort()).toEqual(["A1", "A2"]);
  });
});

describe("review: schedule holds", () => {
  it("round robin: every pair once, everyone at most once per round, home/away balanced", () => {
    for (let n = 2; n <= 12; n++) {
      const ids = Array.from({ length: n }, (_, i) => `t${i}`);
      const rounds = roundRobin(ids);
      const pairs = new Set<string>();
      const home = new Map<string, number>();
      for (const r of rounds) {
        const seen = new Set<string>();
        for (const [a, b] of r) {
          expect(seen.has(a) || seen.has(b)).toBe(false);
          seen.add(a);
          seen.add(b);
          pairs.add([a, b].sort().join("-"));
          home.set(a, (home.get(a) ?? 0) + 1);
        }
      }
      expect(pairs.size).toBe((n * (n - 1)) / 2);
      for (const id of ids) {
        const h = home.get(id) ?? 0;
        expect(Math.abs(h - (n - 1 - h))).toBeLessThanOrEqual(1);
      }
    }
  });

  it("packing over several fields never puts a team twice in a slot and is deterministic", () => {
    const groups: Group[] = [
      group("A", ["a1", "a2", "a3", "a4", "a5"]),
      group("B", ["b1", "b2", "b3", "b4"]),
      group("C", ["c1", "c2", "c3"]),
    ];
    for (const fields of [1, 2, 3, 4]) {
      const st = groupStage({ fields });
      const plan = scheduleGroupStage(st, groups, { start: "2027-01-09T23:30" });
      const again = scheduleGroupStage(st, groups, { start: "2027-01-09T23:30" });
      expect(again).toEqual(plan);
      const bySlot = new Map<string, string[]>();
      for (const x of plan) {
        const keys = bySlot.get(x.scheduledAt) ?? [];
        for (const r of [x.home, x.away]) keys.push(JSON.stringify(r));
        bySlot.set(x.scheduledAt, keys);
      }
      for (const keys of bySlot.values()) expect(new Set(keys).size).toBe(keys.length);
      expect(plan).toHaveLength(10 + 6 + 3);
    }
  });
});

describe("review: schedule breaks", () => {
  it("retime reports a knockout match placed before its feeding group stage ends", () => {
    const groups: [Group, Group] = [group("A", ["a1", "a2", "a3"]), group("B", ["b1", "b2", "b3"])];
    const gStage = groupStage({ fields: 1 });
    const gm = scheduleGroupStage(gStage, groups, { start: "2027-01-09T09:00" });
    const end = stageEnd(gStage, gm);
    const kStage: Stage = { ...groupStage({ fields: 1 }), id: "ko", kind: "bracket", order: 2 };
    const ko = scheduleSpecs(kStage, semifinalBracket("ko", groups), { start: "2027-01-09T09:00" });
    const { conflicts, matches } = retime(kStage, ko, "2027-01-09T09:00");
    expect(matches[0]!.scheduledAt < end!).toBe(true);
    expect(conflicts.length).toBeGreaterThan(0);
  });
});

void packSlots;
void play;
void ranks;

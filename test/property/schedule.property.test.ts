import fc from "fast-check";
import { describe, it, expect } from "vitest";
import { roundRobin, scheduleGroupStage } from "../../src/core/schedule";
import { addMinutes } from "../../src/core/time";
import type { Match, Stage } from "../../src/core/types";
import { groupStage } from "../core/fixtures";
import {
  fieldCount,
  groupSizes,
  groupsOfSizes,
  ids,
  legCount,
  runOptions,
  START,
  teamCount,
} from "./support";

type PlanStage = Pick<Stage, "fields" | "matchMinutes" | "pauseMinutes"> & { legs: 1 | 2 };

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
const teamOf = (ref: Match["home"]): string => (ref.kind === "team" ? ref.teamId : "");

describe("round robin plan", () => {
  it("lets every pair meet once, or twice with a return round", () => {
    fc.assert(
      fc.property(teamCount, fc.boolean(), (n, double) => {
        const teams = ids("T", n);
        const counts = new Map<string, number>();
        for (const round of roundRobin(teams, { double })) {
          for (const [home, away] of round) {
            counts.set(pairKey(home, away), (counts.get(pairKey(home, away)) ?? 0) + 1);
          }
        }
        const expected = double ? 2 : 1;
        const pairs = (n * (n - 1)) / 2;
        expect(counts.size).toBe(pairs);
        expect([...counts.values()].every((count) => count === expected)).toBe(true);
      }),
      runOptions,
    );
  });

  it("lets no team play twice in one round", () => {
    fc.assert(
      fc.property(teamCount, fc.boolean(), (n, double) => {
        for (const round of roundRobin(ids("T", n), { double })) {
          const players = round.flat();
          expect(new Set(players).size).toBe(players.length);
        }
      }),
      runOptions,
    );
  });

  it("keeps home and away games of a team within one of each other", () => {
    fc.assert(
      fc.property(teamCount, fc.boolean(), (n, double) => {
        const balance = new Map<string, number>();
        for (const round of roundRobin(ids("T", n), { double })) {
          for (const [home, away] of round) {
            balance.set(home, (balance.get(home) ?? 0) + 1);
            balance.set(away, (balance.get(away) ?? 0) - 1);
          }
        }
        expect([...balance.values()].every((diff) => Math.abs(diff) <= 1)).toBe(true);
      }),
      runOptions,
    );
  });
});

describe("group stage plan", () => {
  const plan = fc.record({
    sizes: groupSizes,
    fields: fieldCount,
    legs: legCount,
    matchMinutes: fc.integer({ min: 5, max: 30 }),
    pauseMinutes: fc.integer({ min: 0, max: 10 }),
  });
  const build = ({ sizes, ...stageOptions }: { sizes: number[] } & PlanStage) => {
    const groups = groupsOfSizes(sizes);
    const stage = groupStage(stageOptions);
    return {
      groups,
      stage,
      matches: scheduleGroupStage(stage, groups, { start: START }),
    };
  };

  it("plays every pair of a group once per leg", () => {
    fc.assert(
      fc.property(plan, (input) => {
        const { groups, stage, matches } = build(input);
        for (const g of groups) {
          const counts = new Map<string, number>();
          for (const m of matches.filter((x) => x.groupId === g.id)) {
            const key = pairKey(teamOf(m.home), teamOf(m.away));
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          const n = g.entrants.length;
          expect(counts.size).toBe((n * (n - 1)) / 2);
          expect([...counts.values()].every((count) => count === (stage.legs ?? 1))).toBe(true);
        }
      }),
      runOptions,
    );
  });

  it("lets no team play twice in one time slot and no field host two matches", () => {
    fc.assert(
      fc.property(plan, (input) => {
        const { matches } = build(input);
        const teamsInSlot = new Set<string>();
        const fieldsInSlot = new Set<string>();
        for (const m of matches) {
          for (const team of [teamOf(m.home), teamOf(m.away)]) {
            const key = `${m.scheduledAt}/${team}`;
            expect(teamsInSlot.has(key)).toBe(false);
            teamsInSlot.add(key);
          }
          const field = `${m.scheduledAt}/${m.field}`;
          expect(fieldsInSlot.has(field)).toBe(false);
          fieldsInSlot.add(field);
        }
      }),
      runOptions,
    );
  });

  it("uses only the fields of the stage and numbers the matches in play order", () => {
    fc.assert(
      fc.property(plan, (input) => {
        const { stage, matches } = build(input);
        expect(matches.every((m) => m.field >= 1 && m.field <= stage.fields)).toBe(true);
        expect(matches.map((m) => m.number)).toEqual(matches.map((_, i) => i + 1));
        const times = matches.map((m) => m.scheduledAt);
        expect(times).toEqual([...times].sort());
      }),
      runOptions,
    );
  });

  it("starts slot k at the start time plus k times match length and pause", () => {
    fc.assert(
      fc.property(plan, (input) => {
        const { stage, matches } = build(input);
        const times = [...new Set(matches.map((m) => m.scheduledAt))];
        times.forEach((time, slot) => {
          expect(time).toBe(addMinutes(START, slot * (stage.matchMinutes + stage.pauseMinutes)));
        });
      }),
      runOptions,
    );
  });
});

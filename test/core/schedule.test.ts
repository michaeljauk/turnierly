import { describe, expect, it } from "vitest";
import { semifinalBracket } from "../../src/core/bracket";
import { refKey } from "../../src/core/refs";
import {
  retime,
  scheduleConflicts,
  roundRobin,
  scheduleGroupStage,
  scheduleSpecs,
  stageEnd,
} from "../../src/core/schedule";
import { addMinutes } from "../../src/core/time";
import type { Group, Match } from "../../src/core/types";
import { group, groupStage } from "./fixtures";

const teams = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

const pairKey = (a: string, b: string): string => [a, b].sort().join("|");

/** Slot index per match, from the scheduled time. */
const slots = (matches: Match[]): Map<string, number> => {
  const times = [...new Set(matches.map((m) => m.scheduledAt))].sort();
  return new Map(matches.map((m) => [m.id, times.indexOf(m.scheduledAt)]));
};

/** The schedule invariants every plan must keep. Returns a list of violations. */
function violations(matches: Match[], groups: Group[], fields: number, double = false): string[] {
  const out: string[] = [];
  const bySlot = new Map<string, Match[]>();
  for (const m of matches) bySlot.set(m.scheduledAt, [...(bySlot.get(m.scheduledAt) ?? []), m]);
  for (const [time, inSlot] of bySlot) {
    const keys = inSlot.flatMap((m) => [refKey(m.home), refKey(m.away)]);
    if (new Set(keys).size !== keys.length) out.push(`participant twice at ${time}`);
    const used = inSlot.map((m) => m.field);
    if (new Set(used).size !== used.length) out.push(`field twice at ${time}`);
    if (used.some((f) => f < 1 || f > fields)) out.push(`field out of range at ${time}`);
  }
  for (const g of groups) {
    const ids = g.entrants.map(refKey);
    const own = matches.filter((m) => m.groupId === g.id);
    const count = new Map<string, number>();
    for (const m of own) {
      const k = pairKey(refKey(m.home), refKey(m.away));
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const c = count.get(pairKey(ids[i] as string, ids[j] as string)) ?? 0;
        if (c !== (double ? 2 : 1)) out.push(`${g.id}: pair ${ids[i]}-${ids[j]} plays ${c}x`);
      }
    }
  }
  const numbers = matches.map((m) => m.number);
  if (new Set(numbers).size !== numbers.length) out.push("duplicate match numbers");
  return out;
}

describe("roundRobin", () => {
  it.each([2, 3, 4, 5, 6, 7, 8, 9])("pairs %i entrants exactly once, nobody twice a round", (n) => {
    const entrants = teams("T", n);
    const rounds = roundRobin(entrants);
    expect(rounds).toHaveLength(n % 2 === 0 ? n - 1 : n);
    const seen = new Set<string>();
    for (const pairs of rounds) {
      const inRound = pairs.flat();
      expect(new Set(inRound).size).toBe(inRound.length);
      for (const [a, b] of pairs) {
        const k = pairKey(a, b);
        expect(seen.has(k)).toBe(false);
        seen.add(k);
      }
    }
    expect(seen.size).toBe((n * (n - 1)) / 2);
  });

  it("plays every pair twice with home and away swapped in a double round", () => {
    const rounds = roundRobin(teams("T", 4), { double: true });
    expect(rounds).toHaveLength(6);
    const directed = rounds.flat().map(([a, b]) => `${a}>${b}`);
    expect(new Set(directed).size).toBe(12);
  });

  it.each([3, 4, 5, 6, 7, 8])("keeps home and away within one for %i entrants", (n) => {
    const balance = new Map<string, number>();
    for (const [a, b] of roundRobin(teams("T", n)).flat()) {
      balance.set(a, (balance.get(a) ?? 0) + 1);
      balance.set(b, (balance.get(b) ?? 0) - 1);
    }
    for (const t of teams("T", n)) expect(Math.abs(balance.get(t) ?? 0)).toBeLessThanOrEqual(1);
  });
});

describe("scheduleGroupStage", () => {
  it("plans a youth day: 2 groups of 5 on 1 field, 12 min matches, 2 min pause", () => {
    const stage = groupStage({ fields: 1, matchMinutes: 12, pauseMinutes: 2 });
    const groups = [group("A", teams("A", 5)), group("B", teams("B", 5))];
    const matches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });

    expect(matches).toHaveLength(20);
    expect(violations(matches, groups, 1)).toEqual([]);
    expect(matches.map((m) => m.scheduledAt)).toEqual(
      Array.from({ length: 20 }, (_, i) => addMinutes("2027-01-09T09:00", i * 14)),
    );
    expect(matches.at(-1)?.scheduledAt).toBe("2027-01-09T13:26");
    expect(stageEnd(stage, matches)).toBe("2027-01-09T13:38");
    expect(matches.map((m) => m.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // Groups take turns on the single field.
    expect(matches.map((m) => m.groupId).join("")).toBe("AB".repeat(10));

    // Rest: each group plays every second slot. Within a group of 5, a team rests one or two
    // of its group's matches, so every gap is 4 or 6 slots (ideal average 5).
    const slot = slots(matches);
    for (const t of [...teams("A", 5), ...teams("B", 5)]) {
      const own = matches
        .filter((m) => refKey(m.home) === `team:${t}` || refKey(m.away) === `team:${t}`)
        .map((m) => slot.get(m.id) ?? -1)
        .sort((a, b) => a - b);
      expect(own).toHaveLength(4);
      const gaps = own.slice(1).map((s, i) => s - (own[i] ?? 0));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(6);
    }
  });

  it("is deterministic for the same input", () => {
    const stage = groupStage({ fields: 2 });
    const groups = [group("A", teams("A", 5)), group("B", teams("B", 4))];
    const a = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    const b = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    expect(b).toEqual(a);
  });

  const configs: [number, number, number][] = [];
  for (const groupCount of [1, 2, 3, 4]) {
    for (const size of [3, 4, 5, 6]) {
      for (const fields of [1, 2, 3, 4]) configs.push([groupCount, size, fields]);
    }
  }
  it.each(configs)("keeps the invariants for %i groups of %i on %i fields", (g, n, fields) => {
    const groups = Array.from({ length: g }, (_, i) => {
      const id = String.fromCharCode(65 + i);
      return group(id, teams(id, n));
    });
    for (const legs of [1, 2] as const) {
      const stage = groupStage({ fields, legs });
      const matches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
      expect(violations(matches, groups, fields, legs === 2)).toEqual([]);
      expect(scheduleConflicts({ stages: [stage], matches })).toEqual([]);
      expect(scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" })).toEqual(matches);
    }
  });

  it("continues the numbering with firstNumber", () => {
    const matches = scheduleGroupStage(groupStage(), [group("A", teams("A", 3))], {
      start: "2027-01-09T09:00",
      firstNumber: 31,
    });
    expect(matches.map((m) => m.number)).toEqual([31, 32, 33]);
  });
});

describe("scheduleSpecs for a bracket", () => {
  it("plays winner and loser refs only after their source match", () => {
    const groups = [group("A", teams("A", 5)), group("B", teams("B", 5))];
    const stage = groupStage({ id: "finals", kind: "bracket", order: 2, fields: 2 });
    const specs = semifinalBracket("finals", [groups[0] as Group, groups[1] as Group], {
      placementsBelow: true,
    });
    const matches = scheduleSpecs(stage, specs, { start: "2027-01-09T14:00", firstNumber: 21 });
    const slot = slots(matches);
    const at = (id: string): number => slot.get(id) ?? -1;
    expect(at("finals-final")).toBeGreaterThan(at("finals-sf1"));
    expect(at("finals-final")).toBeGreaterThan(at("finals-sf2"));
    expect(at("finals-third")).toBeGreaterThan(at("finals-sf2"));
    expect(matches).toHaveLength(7);
    expect(violations(matches, [], 2)).toEqual([]);
  });
});

describe("retime", () => {
  it("recomputes times after a manual reorder and keeps the numbers", () => {
    const stage = groupStage({ fields: 1 });
    const groups = [group("A", teams("A", 4))];
    const matches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    const reordered = [...matches].reverse();
    const { matches: out, conflicts } = retime(stage, reordered, "2027-01-09T10:00");
    expect(conflicts).toEqual([]);
    expect(out.map((m) => m.id)).toEqual(reordered.map((m) => m.id));
    expect(out.map((m) => m.scheduledAt)).toEqual(
      Array.from({ length: 6 }, (_, i) => addMinutes("2027-01-09T10:00", i * 14)),
    );
    expect(out.map((m) => m.number)).toEqual(reordered.map((m) => m.number));
  });

  it("reports a team twice in one slot and a final before its semifinal", () => {
    const stage = groupStage({ fields: 2 });
    const groups = [group("A", teams("A", 4))];
    const matches = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    // Put two matches of A1 into the first slot.
    const a1 = matches.filter((m) => refKey(m.home) === "team:A1" || refKey(m.away) === "team:A1");
    const rest = matches.filter((m) => !a1.includes(m));
    const { conflicts } = retime(stage, [...a1, ...rest], "2027-01-09T09:00");
    expect(conflicts.some((c) => c.kind === "participantOverlap")).toBe(true);

    const bracket = scheduleSpecs(
      groupStage({ id: "finals", kind: "bracket", fields: 1 }),
      semifinalBracket("finals", [group("A", teams("A", 2)), group("B", teams("B", 2))]),
      { start: "2027-01-09T12:00" },
    );
    const final = bracket.find((m) => m.id === "finals-final") as Match;
    const { conflicts: c2 } = retime(
      groupStage({ id: "finals", kind: "bracket", fields: 1 }),
      [final, ...bracket.filter((m) => m !== final)],
      "2027-01-09T12:00",
    );
    expect(c2.filter((c) => c.kind === "sourceNotFinished").map((c) => c.matchId)).toEqual([
      "finals-final",
      "finals-final",
    ]);
  });

  it("checks against the whole tournament with context", () => {
    const groups: [Group, Group] = [group("A", teams("A", 3)), group("B", teams("B", 3))];
    const gStage = groupStage({ fields: 1 });
    const kStage = groupStage({ id: "ko", kind: "bracket", order: 2, fields: 1 });
    const gm = scheduleGroupStage(gStage, groups, { start: "2027-01-09T09:00" });
    const end = stageEnd(gStage, gm) as string;
    const ko = scheduleSpecs(kStage, semifinalBracket("ko", groups), { start: end });
    const context = { stages: [gStage, kStage], matches: [...gm, ...ko] };

    expect(retime(kStage, ko, end, context).conflicts).toEqual([]);

    // Starting the knockout one minute early: the first semifinal (1A-2B) starts before the
    // last match of group B ends (group A ended a slot earlier), and it shares field 1 with it.
    const early = retime(kStage, ko, addMinutes(end, -1), context).conflicts;
    expect(early.filter((c) => c.kind === "sourceNotFinished").map((c) => c.detail)).toEqual([
      "groupRank:B:2",
    ]);
    expect(early.filter((c) => c.kind === "fieldOverlap").map((c) => c.matchId)).toEqual([
      "ko-sf1",
    ]);
  });
});

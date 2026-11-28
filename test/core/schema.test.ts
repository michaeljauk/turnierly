import { describe, expect, it } from "vitest";
import { scheduleGroupStage } from "../../src/core/schedule";
import { settingsSchema, tournamentStateSchema } from "../../src/core/schema";
import { addMinutes, isLocalDateTime } from "../../src/core/time";
import { group, groupStage, settings, state, team } from "./fixtures";

describe("time", () => {
  it("adds minutes across midnight and month ends", () => {
    expect(addMinutes("2027-01-09T23:50", 14)).toBe("2027-01-10T00:04");
    expect(addMinutes("2027-01-31T23:59", 1)).toBe("2027-02-01T00:00");
  });

  it("rejects malformed and impossible times", () => {
    expect(isLocalDateTime("2027-01-09T09:00")).toBe(true);
    expect(isLocalDateTime("2027-02-30T09:00")).toBe(false);
    expect(isLocalDateTime("2027-01-09T24:00")).toBe(false);
    expect(isLocalDateTime("2027-01-09 09:00")).toBe(false);
    expect(() => addMinutes("09:00", 5)).toThrow(RangeError);
  });
});

describe("schema", () => {
  it("accepts a planned tournament", () => {
    const stage = groupStage();
    const groups = [group("A", ["A1", "A2", "A3"])];
    const s = state({
      teams: ["A1", "A2", "A3"].map(team),
      stages: [stage],
      groups,
      matches: scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" }),
    });
    expect(tournamentStateSchema.safeParse(s).success).toBe(true);
  });

  it("rejects a criterion listed twice, a bad time and a negative score", () => {
    expect(
      settingsSchema.safeParse(settings({ tiebreakOrder: ["points", "lots", "points"] })).success,
    ).toBe(false);
    expect(settingsSchema.safeParse(settings({ startAt: "2027-01-09T25:00" })).success).toBe(false);
    const stage = groupStage();
    const groups = [group("A", ["A1", "A2"])];
    const [match] = scheduleGroupStage(stage, groups, { start: "2027-01-09T09:00" });
    const bad = state({ matches: [{ ...match!, score: { home: -1, away: 0 } }] });
    expect(tournamentStateSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown ref kind", () => {
    const stage = groupStage();
    const bad = state({
      stages: [stage],
      groups: [{ id: "A", stageId: "groups", name: "Gruppe A", entrants: [{ kind: "seed" }] }],
    } as never);
    expect(tournamentStateSchema.safeParse(bad).success).toBe(false);
  });
});

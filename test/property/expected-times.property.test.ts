import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { expectedTimes, type PlanMatch } from "../../public/js/expected-times.js";
import { addMinutes, toMinutes } from "../../src/core/time";
import { buildPublicSnapshot } from "../../src/room/snapshot";
import type { RoomMeta } from "../../src/room/types";
import { plannedTournament, runOptions } from "./support";

const meta: RoomMeta = {
  tournamentId: "t1",
  orgId: "o1",
  slug: "cup",
  name: "Cup",
  date: "2027-01-09",
  venue: null,
  visibility: "public",
  createdAt: "2027-01-01T00:00:00Z",
  helperLinks: [],
};

interface Plan {
  stages: { id: string; matchMinutes: number; pauseMinutes: number }[];
  matches: PlanMatch[];
}

/**
 * A tournament under way: the first `done` matches of the plan are over, the next one runs, each
 * with its own delay against the plan (early or late), and `now` lies after the last recorded time.
 */
const underWay = fc
  .record({
    state: plannedTournament,
    donePercent: fc.integer({ min: 0, max: 100 }),
    delays: fc.array(fc.integer({ min: -5, max: 30 }), { minLength: 40, maxLength: 40 }),
    live: fc.boolean(),
    wait: fc.integer({ min: 0, max: 40 }),
  })
  .map(({ state, donePercent, delays, live, wait }): { plan: Plan; now: string } => {
    const snapshot = buildPublicSnapshot(meta, state, 1, "2027-01-09T08:00:00Z");
    const length = (m: PlanMatch) =>
      snapshot.stages.find((s) => s.id === m.stageId)?.matchMinutes ?? 0;
    const done = Math.floor((snapshot.matches.length * donePercent) / 100);
    let last = snapshot.matches[0]?.scheduledAt ?? "2027-01-09T09:00";
    const later = (time: string) => (toMinutes(time) > toMinutes(last) ? time : last);
    const matches = snapshot.matches.map((m, i): PlanMatch => {
      const delay = delays[i % delays.length] ?? 0;
      const startedAt = addMinutes(m.scheduledAt, Math.max(0, delay));
      if (i < done) {
        const finishedAt = addMinutes(startedAt, length(m) + Math.max(-length(m) + 1, delay));
        last = later(finishedAt);
        return { ...m, status: "final", startedAt, finishedAt };
      }
      if (i === done && live) {
        last = later(startedAt);
        return { ...m, status: "live", startedAt, finishedAt: null };
      }
      return { ...m, status: "scheduled", startedAt: null, finishedAt: null };
    });
    return { plan: { stages: snapshot.stages, matches }, now: addMinutes(last, wait) };
  });

const minutes = (time: string | undefined): number => toMinutes(time as string);
const lengthOf = (plan: Plan, m: PlanMatch): number =>
  plan.stages.find((s) => s.id === m.stageId)?.matchMinutes ?? 0;

/** Expected start and end of every match that has not started. */
function intervals(plan: Plan, now: string) {
  const f = expectedTimes(plan, now);
  return plan.matches
    .filter((m) => m.status === "scheduled")
    .map((m) => {
      const start = minutes(f[m.id]?.start);
      return { match: m, start, end: start + lengthOf(plan, m) };
    });
}

/** Expected end of any match: recorded, running or forecast. */
function endOf(plan: Plan, now: string, m: PlanMatch): number {
  const length = lengthOf(plan, m);
  if (m.status === "final") {
    return m.finishedAt ? minutes(m.finishedAt) : minutes(m.scheduledAt) + length;
  }
  if (m.status === "live") {
    return Math.max(minutes(now), minutes(m.startedAt ?? m.scheduledAt) + length);
  }
  return minutes(expectedTimes(plan, now)[m.id]?.start) + length;
}

const teamsOf = (m: PlanMatch): string[] =>
  [m.home, m.away].flatMap((slot) => (slot.kind === "team" ? [slot.teamId] : []));

describe("expected times", () => {
  it("are never earlier than the plan", () => {
    fc.assert(
      fc.property(underWay, ({ plan, now }) => {
        const f = expectedTimes(plan, now);
        for (const m of plan.matches.filter((x) => x.status === "scheduled")) {
          expect(minutes(f[m.id]?.start)).toBeGreaterThanOrEqual(minutes(m.scheduledAt));
          expect(minutes(f[m.id]?.at)).toBeGreaterThanOrEqual(minutes(m.scheduledAt));
          expect(minutes(f[m.id]?.at)).toBeGreaterThanOrEqual(minutes(f[m.id]?.start) - 4);
        }
      }),
      runOptions,
    );
  });

  it("only move later when time passes without an event", () => {
    fc.assert(
      fc.property(underWay, fc.integer({ min: 1, max: 90 }), ({ plan, now }, wait) => {
        const before = expectedTimes(plan, now);
        const after = expectedTimes(plan, addMinutes(now, wait));
        for (const [id, value] of Object.entries(before)) {
          expect(minutes(after[id]?.start)).toBeGreaterThanOrEqual(minutes(value.start));
          expect(minutes(after[id]?.at)).toBeGreaterThanOrEqual(minutes(value.at));
        }
      }),
      runOptions,
    );
  });

  it("only move later when a match started or ended later", () => {
    fc.assert(
      fc.property(
        underWay,
        fc.nat(),
        fc.integer({ min: 1, max: 30 }),
        ({ plan, now }, pick, delay) => {
          const recorded = plan.matches.filter((m) => m.status !== "scheduled");
          fc.pre(recorded.length > 0);
          const target = recorded[pick % recorded.length] as PlanMatch;
          const moved: PlanMatch =
            target.status === "live"
              ? { ...target, startedAt: addMinutes(target.startedAt as string, delay) }
              : { ...target, finishedAt: addMinutes(target.finishedAt as string, delay) };
          const later = { ...plan, matches: plan.matches.map((m) => (m === target ? moved : m)) };
          const laterNow = addMinutes(now, delay);
          const before = expectedTimes(plan, laterNow);
          const after = expectedTimes(later, laterNow);
          for (const [id, value] of Object.entries(before)) {
            expect(minutes(after[id]?.start)).toBeGreaterThanOrEqual(minutes(value.start));
          }
        },
      ),
      runOptions,
    );
  });

  it("never put a team or a field into two matches at once", () => {
    fc.assert(
      fc.property(underWay, ({ plan, now }) => {
        const all = intervals(plan, now);
        for (const [i, a] of all.entries()) {
          for (const b of all.slice(i + 1)) {
            const shared =
              a.match.field === b.match.field ||
              teamsOf(a.match).some((team) => teamsOf(b.match).includes(team));
            if (!shared) continue;
            expect(a.end <= b.start || b.end <= a.start).toBe(true);
          }
        }
      }),
      runOptions,
    );
  });

  it("start a match of the final round only after the matches that decide its teams", () => {
    fc.assert(
      fc.property(underWay, ({ plan, now }) => {
        const byNumber = new Map(plan.matches.map((m) => [m.number, m]));
        for (const { match, start } of intervals(plan, now)) {
          for (const slot of [match.home, match.away]) {
            if (slot.kind !== "placeholder") continue;
            const { key, matchNumber, groupId, stageId } = slot.label;
            const feeders =
              key === "matchWinner" || key === "matchLoser"
                ? [byNumber.get(matchNumber as number)].filter((m) => m !== undefined)
                : plan.matches.filter(
                    (m) =>
                      m.groupId !== null &&
                      (key === "groupRank" ? m.groupId === groupId : m.stageId === stageId),
                  );
            expect(feeders.length).toBeGreaterThan(0);
            for (const feeder of feeders) {
              expect(start).toBeGreaterThanOrEqual(endOf(plan, now, feeder));
            }
          }
        }
      }),
      runOptions,
    );
  });
});

// Types of expected-times.js for the room and the tests.

export const LATE_MINUTES: 5;
export const ROUND_MINUTES: 5;

/** A slot of a match as the snapshot names it: a team, or the source that decides it. */
export type PlanSlot =
  | { kind: "team"; teamId: string }
  | {
      kind: "placeholder";
      label: {
        key: string;
        matchNumber?: number | null;
        groupId?: string;
        stageId?: string;
      };
    };

/** What the forecast reads of a match: the plan, the state and the recorded times. */
export interface PlanMatch {
  id: string;
  number: number;
  stageId: string;
  groupId: string | null;
  field: number;
  scheduledAt: string;
  status: "scheduled" | "live" | "final";
  startedAt: string | null;
  finishedAt: string | null;
  home: PlanSlot;
  away: PlanSlot;
}

export interface Expected {
  /** Expected start before rounding. */
  start: string;
  /** What people see: the plan while on time, else the expected start rounded up. */
  at: string;
  /** The time is a lower bound: an open slot waits for a match that has not started. */
  notBefore: boolean;
}

export function minutesOf(local: string | null | undefined): number;

export function wallClock(instant: Date | number | string, timeZone: string): string | null;

export function expectedTimes(
  plan: {
    stages: readonly { id: string; matchMinutes: number; pauseMinutes: number }[];
    matches: readonly PlanMatch[];
  },
  now: string,
): Record<string, Expected>;

export function withExpectedTimes<
  S extends {
    tournament: { showExpectedTimes?: boolean };
    stages: readonly { id: string; matchMinutes: number; pauseMinutes: number }[];
    matches: readonly PlanMatch[];
  },
>(
  snapshot: S,
  now: string | null,
): Omit<S, "matches"> & {
  matches: (S["matches"][number] & { expectedAt: string | null; expectedNotBefore: boolean })[];
};

export function minutesBehind(snapshot: {
  matches: readonly {
    scheduledAt: string;
    number: number;
    field: number;
    status: string;
    expectedAt?: string | null;
  }[];
}): number;

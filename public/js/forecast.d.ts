// Types of forecast.js for the tests.

export const TICK_MS: 60_000;

type Snapshot = {
  tournament?: { timezone?: string; showExpectedTimes?: boolean };
  stages: { id: string; matchMinutes: number }[];
  matches: { id: string; status: string; stageId: string; startedAt?: string | null }[];
};

export function clockOf(snapshot: Snapshot): string | null;
export function forecastNow<S extends Snapshot>(snapshot: S): { shown: S; now: string | null };
export function timingOf<S extends Snapshot>(
  snapshot: S,
): { shown: S; now: string | null; key: string };
export function onEveryMinute(tick: () => void): void;
export function createForecast<S extends Snapshot>(page: {
  draw: (shown: S) => void;
}): {
  show(next: S): void;
  redraw(): void;
};

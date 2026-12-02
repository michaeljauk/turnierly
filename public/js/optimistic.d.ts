// Types of optimistic.js for the tests. Not used by the pages.
export function snapshotGate(): {
  begin(): void;
  offer<T>(snapshot: T): T | null;
  end<T>(answer?: T | null): T | null;
};
export function laterSnapshot<T extends { version: number }>(
  current: T | null | undefined,
  next: T | null | undefined,
): T | null | undefined;
export function rollsBack(command: { type: string }): boolean;
export function shownPenalties(
  match: { id: string; penalties: { home: number; away: number } | null },
  pending: {
    command: {
      type: string;
      matchId: string;
      penalties?: { home: number; away: number } | null;
    };
  }[],
): { home: number; away: number } | null;

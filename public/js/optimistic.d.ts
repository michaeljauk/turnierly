// Types of optimistic.js for the tests. Not used by the pages.
export function snapshotGate(): {
  begin(): void;
  offer<T>(snapshot: T): T | null;
  end<T>(answer?: T | null): T | null;
};
export function rollsBack(command: { type: string }): boolean;

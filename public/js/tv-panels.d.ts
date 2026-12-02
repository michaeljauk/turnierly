// Types of tv-panels.js for the tests. Not used by the pages.
export const PANEL_MS: number;
export type Panel = { kind: "now" | "tables" | "plan"; page: number };
type Lane<M> = { field: number; live: M[]; next: M | null };
export function fieldLanes<M extends { field: number; status: string }>(matches: M[]): Lane<M>[];
export function splitPages<T>(items: T[], pages: number): T[][];
export function panelSequence(input: { tablePages: number }): Panel[];
type Scored = { id: string; score: { home: number; away: number } | null };
export function changedScores(before: Scored[], after: Scored[]): string[];
export function createRotation(input: {
  show: (panel: Panel, state: { fresh: boolean; index: number; count: number }) => void;
  ms?: number;
}): {
  set: (panels: Panel[]) => void;
  goal: () => void;
  stop: () => void;
};

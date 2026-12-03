// Types of tv-panels.js for the tests. Not used by the pages.
export const PANEL_MS: number;
export type Panel = { kind: "now" | "tables" | "plan"; page: number };
type Lane<M> = { field: number; live: M | null; next: M | null };
export function fieldLanes<M extends { field: number; status: string }>(matches: M[]): Lane<M>[];
export function splitPages<T>(items: T[], pages: number): T[][];
export function panelSequence(input: { nowPages: number; tablePages: number }): Panel[];
export function tickerMatches<
  M extends { id: string; field: number; number: number; status: string },
>(matches: M[], shown: M[]): M[];
export const TICKER_WRAP_FROM: number;
export const MIN_TICKER_NAME_CHARS: number;
export function tickerName(input: {
  name: string;
  shortName: string;
  visibleChars: number;
}): string;
export function tickerFits(input: { visibleChars: number[]; overflowing: boolean }): boolean;
export function tickerColumns(input: { liveCount: number; fits: boolean }): number;
export function pageOfField(runs: { field: number }[][], field: number): number;
export function layoutKey(snapshot: {
  matches: object[];
  groups: object[];
  teams: object[];
  tournament: { name: string };
}): string;
type Scored = { id: string; score: { home: number; away: number } | null };
export function changedScores(before: Scored[], after: Scored[]): string[];
export function createRotation(input: {
  show: (
    panel: Panel,
    state: { fresh: boolean; index: number; count: number; elapsed: number },
  ) => void;
}): {
  set: (panels: Panel[]) => void;
  goal: (panel: Panel) => void;
  stop: () => void;
};

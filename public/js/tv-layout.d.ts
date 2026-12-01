// Types of tv-layout.js for the tests. Not used by the pages.
type Layout = {
  perColumn: number | "all";
  rows: number;
  rowHeight: number | null;
};
type Use = { used: number; room: number; header: number; tallest: number };
type Rect = { top: number; bottom: number };
type Timers = {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};
type PlanSnapshot = {
  version: number;
  matches: { status: string; field: number | string }[];
};
type RawCard = {
  clientWidth: number;
  clientHeight: number;
  rect: Rect;
  paddingTop: string;
  paddingBottom: string;
};
type RowRects = {
  tables: { bottom: number }[];
  header: { height: number }[];
  body: { height: number }[];
};

export const MIN_ROW: number;
export const MAX_ROW: number;
export function fullLayout(input: {
  room: number;
  screen: number;
  matchCount: number;
  portrait: boolean;
  limit: number;
}): Layout;
export function usesOneField(matches: { field: number | string }[]): boolean;
export function anchorIndex(matches: { status: string }[]): number;
export function windowStart(anchor: number, perColumn: number | "all"): number;
export function rowsThatFit(pass: {
  rows: number;
  room: number;
  header: number;
  tallest: number;
}): number;
export function layoutKey(input: {
  snapshot: PlanSnapshot;
  card: { width: number; height: number };
  screen: number;
  portrait: boolean;
}): string;
export function cardBox(raw: RawCard): {
  width: number;
  height: number;
  rect: Rect;
  padding: Rect;
  room: number;
};
export function columnMatches<T>(
  matches: T[],
  from: number,
  perColumn: number | "all",
): { left: T[]; right: T[] };
export function columnOptions(matches: { field: number | string }[]): {
  short: boolean;
  hideField: boolean;
  penaltyBelow: boolean;
};
export function settleFull(input: {
  matchCount: number;
  anchor: number;
  limit: number;
  measure: (input: { limit: number; matchCount: number }) => Layout;
  draw: (from: number, layout: Layout) => void;
  used: () => Use;
}): number | "all";
export function tableUse(
  tables: { bottom: number }[],
  card: Rect,
  padding: Rect,
  rows: { header: { height: number }[]; body: { height: number }[] },
): Use;
export function afterFonts(
  fonts: { status: string; ready: Promise<unknown> } | undefined,
  run: () => void,
): void;
export function debounce(run: () => void, delay: number, timers?: Timers): () => void;
export function layoutGate(): {
  needsDraw: (key: string, force: boolean) => boolean;
  startLimit: (force: boolean) => number;
  drawn: (key: string, perColumn: number | "all") => void;
};
export function layoutFull(input: {
  gate: ReturnType<typeof layoutGate>;
  snapshot: PlanSnapshot;
  force: boolean;
  page: {
    readCard: () => RawCard;
    screen: () => number;
    portrait: () => boolean;
    draw: (from: number, layout: Layout) => void;
    readRows: () => RowRects;
  };
}): void;
export function listenFull(input: {
  target: { addEventListener: (type: string, listener: () => void) => void };
  fonts: { status: string; ready: Promise<unknown> } | undefined;
  render: (force?: boolean) => void;
  delay: number;
  timers?: Timers;
}): void;

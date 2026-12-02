// Types of tv-layout.js for the tests. Not used by the pages.
type Layout = {
  perColumn: number | "all";
  rows: number;
  rowHeight: number | null;
};
type Use = { used: number; room: number; lead: number; header: number; tallest: number };
type Rect = { top: number; bottom: number };
type Span = { first: number; last: number };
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
  tables: Rect[];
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
  columns?: number;
}): Layout;
export function usesOneField(matches: { field: number | string }[]): boolean;
export function anchorSpan(matches: { status: string }[]): Span;
export function windowStart(input: {
  span: Span;
  perColumn: number | "all";
  matchCount: number;
  columns?: number;
}): number;
export function earlierOpen(
  matches: { status: string; number: number }[],
  from: number,
): { numbers: { number: number; live: boolean }[]; more: number } | null;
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
  columns?: number,
): { left: T[]; right: T[] };
export function numberDigits(matches: { number: number }[]): number;
export function columnOptions(matches: { field: number | string; number: number }[]): {
  short: boolean;
  hideField: boolean;
  penaltyBelow: boolean;
  numberDigits: number;
};
export function settleFull(input: {
  matchCount: number;
  span: Span;
  measure: (input: { limit: number; matchCount: number; lead: number }) => Layout;
  draw: (from: number, layout: Layout) => void;
  used: () => Use;
  columns?: number;
}): void;
export function tableUse(
  tables: Rect[],
  card: Rect,
  padding: Rect,
  rows: { header: { height: number }[]; body: { height: number }[] },
): Use;
export function afterFonts(
  fonts: { status: string; ready: Promise<unknown> } | undefined,
  run: () => void,
): void;
export function debounce(run: () => void, delay: number): () => void;
export function layoutGate(): {
  needsDraw: (key: string, force: boolean) => boolean;
  drawn: (key: string) => void;
};
export function layoutFull(input: {
  gate: ReturnType<typeof layoutGate>;
  snapshot: PlanSnapshot;
  force: boolean;
  page: {
    readCard: () => RawCard;
    screen: () => number;
    portrait: () => boolean;
    columns?: () => number;
    draw: (from: number, layout: Layout) => void;
    readRows: () => RowRects;
  };
}): void;
export function listenFull(input: {
  target: { addEventListener: (type: string, listener: () => void) => void };
  fonts: { status: string; ready: Promise<unknown> } | undefined;
  render: (force?: boolean) => void;
  delay: number;
}): void;

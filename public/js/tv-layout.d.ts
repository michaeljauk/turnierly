// Types of tv-layout.js for the tests. Not used by the pages.
export const MIN_ROW: number;
export const MAX_ROW: number;
export function fullLayout(input: {
  room: number;
  screen: number;
  matchCount: number;
  portrait: boolean;
  limit?: number;
}): { perColumn: number | "all"; rows: number; rowHeight: number | null };
export function usesOneField(matches: { field: number | string }[]): boolean;
export function windowStart(openIndex: number, perColumn: number | "all"): number;
export function rowsThatFit(pass: {
  rows: number;
  room: number;
  header: number;
  tallest: number;
}): number;
export function layoutKey(input: {
  version: number;
  width: number;
  height: number;
  matchCount: number;
  oneField: boolean;
  portrait: boolean;
}): string;
export function settleFull(input: {
  matchCount: number;
  openIndex: number;
  measure: (
    limit: number,
    matchCount: number,
  ) => { perColumn: number | "all"; rows: number; rowHeight: number | null };
  draw: (
    from: number,
    layout: { perColumn: number | "all"; rows: number; rowHeight: number | null },
  ) => void;
  used: () => { used: number; room: number; header: number; tallest: number };
}): number;
export function tableUse(
  tables: { bottom: number }[],
  card: { top: number; bottom: number },
  padding: { top: number; bottom: number },
  rows?: { header: { height: number }[]; body: { height: number }[] },
): { used: number; room: number; header: number; tallest: number };
export function afterFonts(
  fonts: { status: string; ready: Promise<unknown> } | undefined,
  run: () => void,
): boolean;
export function debounce(
  run: () => void,
  delay: number,
  timers?: {
    setTimeout: (run: () => void, ms: number) => unknown;
    clearTimeout: (id: unknown) => void;
  },
): () => void;
export function layoutGate(): {
  needsDraw: (key: string, force?: boolean) => boolean;
  drawn: (key: string) => void;
};

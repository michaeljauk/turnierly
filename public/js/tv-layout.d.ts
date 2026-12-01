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

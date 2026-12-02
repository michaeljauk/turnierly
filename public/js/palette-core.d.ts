// Types of palette-core.js for the tests. Not used by the pages.
export function matchScore(query: string, text: string): number;
export function filterItems<T extends { label: string; keywords?: string }>(
  items: T[],
  query: string,
  limit?: number,
): T[];
export const SEQUENCE_MS: number;
export function shortcuts(
  bindings: Record<string, string>,
  sequenceMs?: number,
): { press(key: string, now: number): string | null };
export function isTyping(
  el: { tagName?: string; isContentEditable?: boolean; type?: string } | null | undefined,
): boolean;

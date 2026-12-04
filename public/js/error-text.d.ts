// Types of error-text.js for the tests. Not used by the pages.
import type { NounWords } from "./fields.js";

/** A text with a `{noun}` or `{nouns}` slot needs `fieldNouns` too. */
export interface ErrorUi {
  errors: Record<string, string>;
  issueTexts: Record<string, string>;
  common: { errorGeneric: string };
  fieldNouns?: Record<string, NounWords>;
}
export function errorMessage(
  body: { code?: string; issues?: { code: string; subject?: string }[] } | null | undefined,
  ui: ErrorUi,
  label?: (subject: string) => string | null,
  noun?: string,
): string;
export function issueLines(
  issues: { code: string; subject?: string }[],
  ui: Pick<ErrorUi, "issueTexts" | "fieldNouns">,
  label?: (subject: string) => string | null,
  noun?: string,
): string[];
export function issueItems(
  issues: { code: string; severity: string; subject?: string }[],
  ui: Pick<ErrorUi, "issueTexts" | "fieldNouns"> & { issues: { unknown: string } },
  label?: (subject: string) => string | null,
  noun?: string,
): { severity: string; line: string }[];

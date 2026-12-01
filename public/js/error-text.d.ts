// Types of error-text.js for the tests. Not used by the pages.
export interface ErrorUi {
  errors: Record<string, string>;
  issueTexts: Record<string, string>;
  common: { errorGeneric: string };
}
export function errorMessage(
  body: { code?: string; issues?: { code: string; subject?: string }[] } | null | undefined,
  ui: ErrorUi,
  label?: (subject: string) => string | null,
): string;
export function issueLines(
  issues: { code: string; subject?: string }[],
  ui: Pick<ErrorUi, "issueTexts">,
  label?: (subject: string) => string | null,
): string[];

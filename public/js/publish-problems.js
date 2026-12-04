// What the "Probleme" section of the publish step says. While teams or the plan are missing, the
// check has nothing to look at, so "no problems" would contradict the list above it. Pure, so
// that a test can run it without a page.

/**
 * The state of the "Probleme" section.
 * - "notChecked": teams or the plan are still missing (`publishMissing`).
 * - "none": the check ran and found nothing.
 * - "list": issues with a text in the catalog.
 * - "unknown": issues, but none with a text in the catalog (a newer server): the section says
 *   that there are problems instead of showing nothing.
 *
 * @param {{ issues?: { code: string, subject?: string }[], publishMissing?: string[] }} snapshot
 * @param {{ issueTexts: Record<string, string> }} ui
 * @returns {"notChecked" | "none" | "list" | "unknown"}
 */
export function problemsState(snapshot, ui) {
  if ((snapshot.publishMissing ?? []).length > 0) return "notChecked";
  const issues = snapshot.issues ?? [];
  if (issues.length === 0) return "none";
  return issues.some((issue) => Object.hasOwn(ui.issueTexts, issue.code)) ? "list" : "unknown";
}

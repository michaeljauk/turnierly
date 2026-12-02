// What an empty list says. While the tournament has no matches, "Gerade ist Pause." and "Kein
// Spiel mehr offen." would be wrong: nothing was planned yet, so every list names the next step.
// Pure, so that a test can run it without a page.

/**
 * True while the tournament has no matches: teams, groups or the plan are still missing.
 * @param {{ matches: unknown[] }} snapshot
 */
export const planPending = (snapshot) => snapshot.matches.length === 0;

/**
 * The text of an empty list.
 * @param {{ matches: unknown[] }} snapshot
 * @param {"noLive" | "noNext" | "noResults" | "noMatches" | "rankingPending"} key The text for a tournament with a plan.
 * @param {Record<string, string>} plan The `plan` texts of the page.
 */
export const emptyText = (snapshot, key, plan) =>
  planPending(snapshot) ? (plan.planPending ?? "") : (plan[key] ?? "");

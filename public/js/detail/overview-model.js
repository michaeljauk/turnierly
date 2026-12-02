// What the tournament overview (direction c) shows: the state of each step and the one next
// step. Pure, so that a test can run it without a page.

/**
 * @typedef {{ status?: string, groupId?: string | null }} OverviewMatch
 * @typedef {{
 *   visibility: string,
 *   state: { teams: unknown[], groups: unknown[], matches: OverviewMatch[] },
 *   groups?: { table: { rows: { needsDecider?: string | null }[] } }[],
 *   helperLinks?: { revokedAt?: string | null }[],
 * }} OverviewSnapshot
 * @typedef {"teams" | "groups" | "schedule" | "publish" | "results"} NextStep
 */

/**
 * Counts of the snapshot that the overview lines name.
 *
 * @param {OverviewSnapshot} snap
 */
export function overviewCounts(snap) {
  const matches = snap.state.matches ?? [];
  return {
    teams: (snap.state.teams ?? []).length,
    groups: (snap.state.groups ?? []).length,
    matches: matches.length,
    finalsMatches: matches.filter((m) => m.groupId === null || m.groupId === undefined).length,
    played: matches.filter((m) => m.status === "final").length,
    live: matches.filter((m) => m.status === "live").length,
    helperLinks: (snap.helperLinks ?? []).filter((link) => !link.revokedAt).length,
    openDecisions: (snap.groups ?? []).filter((g) => g.table.rows.some((r) => r.needsDecider))
      .length,
    isPublic: snap.visibility === "public",
  };
}

/**
 * The one step the overview offers as its main action: the first missing part of the setup,
 * then publishing, then the results of the day.
 *
 * @param {ReturnType<typeof overviewCounts>} counts
 * @returns {NextStep}
 */
export function nextStep(counts) {
  if (counts.teams === 0) return "teams";
  if (counts.groups === 0) return "groups";
  if (counts.matches === 0) return "schedule";
  if (!counts.isPublic) return "publish";
  return "results";
}

/**
 * Done marks of the setup steps. The final round is optional, so it never blocks.
 *
 * @param {ReturnType<typeof overviewCounts>} counts
 * @returns {{ step: string, done: boolean, optional?: boolean }[]}
 */
export function setupChecklist(counts) {
  return [
    { step: "settings", done: true },
    { step: "teams", done: counts.teams > 0 },
    { step: "groups", done: counts.groups > 0 },
    { step: "schedule", done: counts.matches > 0 },
    { step: "finals", done: counts.finalsMatches > 0, optional: true },
  ];
}

// What the tournament overview shows: the state of each step and the one next
// step. Pure, so that a test can run it without a page.

/**
 * @typedef {{ status?: string, groupId?: string | null, stageId?: string }} OverviewMatch
 * @typedef {{ stageId?: string } & Record<string, unknown>} OverviewGroup
 * @typedef {{ id: string, kind: string, order: number }} OverviewStage
 * @typedef {{
 *   visibility: string,
 *   state: {
 *     teams: unknown[],
 *     groups: OverviewGroup[],
 *     matches: OverviewMatch[],
 *     stages?: OverviewStage[],
 *   },
 *   groups?: { table: { rows: { needsDecider?: string | null }[] } }[],
 *   helperLinks?: { revokedAt?: string | null }[],
 * }} OverviewSnapshot
 * @typedef {"teams" | "groups" | "schedule" | "publish" | "results"} NextStep
 */

/**
 * Tells whether a group or a match belongs to the final round: it sits in a stage after the
 * first group stage, so a final that is played as a follow-up group counts as the final, not as
 * one more group.
 *
 * @param {OverviewSnapshot["state"]} state
 * @returns {(item: { stageId?: string }) => boolean}
 */
function inFinalRound(state) {
  const first = [...(state.stages ?? [])]
    .sort((a, b) => a.order - b.order)
    .find((stage) => stage.kind === "group");
  return (item) => first !== undefined && item.stageId !== undefined && item.stageId !== first.id;
}

/**
 * Counts of the snapshot that the overview lines name.
 *
 * @param {OverviewSnapshot} snap
 */
export function overviewCounts(snap) {
  const matches = snap.state.matches ?? [];
  const isFinalRound = inFinalRound(snap.state);
  return {
    teams: (snap.state.teams ?? []).length,
    groups: (snap.state.groups ?? []).filter((group) => !isFinalRound(group)).length,
    matches: matches.length,
    finalsMatches: matches.filter(
      (m) => m.groupId === null || m.groupId === undefined || isFinalRound(m),
    ).length,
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

// The group step: how many groups a team list suggests and how the teams spread over them. Pure,
// so that a test can run it without a page.

/** A group of up to five teams plays everyone once in a reasonable time. */
const TEAMS_PER_GROUP = 5;
const MAX_GROUPS = 16;

/**
 * The suggested number of groups: about five teams each, at least one.
 * @param {number} teamCount
 */
export const defaultGroupCount = (teamCount) =>
  Math.min(MAX_GROUPS, Math.max(1, Math.ceil(teamCount / TEAMS_PER_GROUP)));

/**
 * Whether the timing typed in the stage form differs from the stored stage.
 * @param {{ matchMinutes: number, pauseMinutes: number, fields: number, legs?: number }} stored
 * @param {{ matchMinutes: number, pauseMinutes: number, fields: number, legs?: number }} typed
 */
export const timingChanged = (stored, typed) =>
  stored.matchMinutes !== typed.matchMinutes ||
  stored.pauseMinutes !== typed.pauseMinutes ||
  stored.fields !== typed.fields ||
  (stored.legs ?? 1) !== (typed.legs ?? 1);

/**
 * Snake order: the 1st team goes to group A, the 2nd to B, and so on, then back. The first teams
 * of the list spread over the groups.
 * @param {readonly string[]} teamIds
 * @param {number} groupCount
 * @returns {Map<string, number>} Group index by team id.
 */
export function snakeAssignment(teamIds, groupCount) {
  const assignment = new Map();
  teamIds.forEach((id, i) => {
    const row = Math.floor(i / groupCount);
    const col = i % groupCount;
    assignment.set(id, row % 2 === 0 ? col : groupCount - 1 - col);
  });
  return assignment;
}

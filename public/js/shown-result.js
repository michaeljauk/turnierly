// The result the helper page shows: the room's result plus the entries the queue still sends on
// its own. Once the queue is empty, the page shows exactly the room's result.

import { pendingEntries } from "./policy.js";

/**
 * @typedef {{ home: number, away: number }} Score
 * @typedef {{ type: string, matchId?: string, side?: "home" | "away", delta?: number, score?: Score, penalties?: Score | null, entryVersion?: number }} Command
 * @typedef {{ command: Command, target?: string, stuck?: boolean, undoes?: Command }} Entry
 * @typedef {{ score: Score, penalties: Score | null }} Result
 */

/**
 * @param {Score} score
 * @param {Command} goal
 * @param {1 | -1} sign
 * @returns {Score}
 */
function withGoal(score, goal, sign) {
  if (!goal.side || !goal.delta) return score;
  return { ...score, [goal.side]: Math.max(0, score[goal.side] + sign * goal.delta) };
}

/**
 * Score and penalties of the match with the pending entries (`pendingEntries`) applied in order.
 * A queued undo reverts the queued entry before it; with none, it reverts the stored entry it
 * takes back when the page knows that entry (`undoes`, goals only). An undo narrowed to a
 * discarded entry (`target`) shows nothing before its answer: the room may not hold that entry.
 *
 * @param {{ id: string, score: Score | null, penalties: Score | null }} match
 * @param {Entry[]} queue
 * @returns {Result}
 */
export function shownResult(match, queue) {
  /** @type {Result} */
  let shown = { score: { ...(match.score ?? { home: 0, away: 0 }) }, penalties: match.penalties };
  /** @type {Result[]} */
  const before = [];
  for (const entry of pendingEntries(queue)) {
    const { command } = entry;
    if (command.matchId !== match.id) continue;
    if (command.type === "undo") {
      if (entry.target !== undefined) continue;
      const previous = command.entryVersion === undefined ? before.pop() : undefined;
      if (previous) shown = previous;
      else if (entry.undoes?.type === "goal") {
        shown = { ...shown, score: withGoal(shown.score, entry.undoes, -1) };
      }
      continue;
    }
    before.push(shown);
    if (command.type === "goal") shown = { ...shown, score: withGoal(shown.score, command, 1) };
    else if (command.type === "setScore" && command.score)
      shown = { ...shown, score: command.score };
    else if (command.type === "setPenalties")
      shown = { ...shown, penalties: command.penalties ?? null };
  }
  return shown;
}

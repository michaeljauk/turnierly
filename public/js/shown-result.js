// The result the helper page shows: the room's result plus the entries the queue still sends on
// its own and the room does not hold yet. Once the queue is empty, the page shows exactly the
// room's result.

import { pendingEntries } from "./policy.js";

/**
 * @typedef {{ home: number, away: number }} Score
 * @typedef {{ type: string, matchId?: string, side?: "home" | "away", delta?: number, score?: Score, penalties?: Score | null, entryVersion?: number }} Command
 * @typedef {{ clientId: string, command: Command, target?: string, stuck?: boolean, undoes?: Command }} Entry
 * @typedef {{ score: Score, penalties: Score | null }} Result
 */

/**
 * The entries that the room does not hold yet: the ones to count as waiting. An entry whose client
 * id is in `storedClientIds` is in the snapshot already and only waits for its answer.
 *
 * @template {{ clientId: string }} E
 * @param {E[]} entries
 * @param {readonly string[]} storedClientIds
 * @returns {E[]}
 */
export function notYetStored(entries, storedClientIds) {
  const stored = new Set(storedClientIds);
  return entries.filter((e) => !stored.has(e.clientId));
}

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
 * An entry whose client id is in `storedClientIds` is in the snapshot already: it is not counted
 * again, also when the live update came before the answer. A queued undo reverts the queued entry
 * before it; with none, or when the snapshot holds that entry, it reverts the entry it takes back
 * when the page knows that entry (`undoes`, goals only). An undo narrowed to a discarded entry
 * (`target`) shows nothing before its answer: the room may not hold that entry.
 *
 * @param {{ match: { id: string, score: Score | null, penalties: Score | null }, queue: Entry[], storedClientIds: readonly string[] }} input
 *   `storedClientIds`: the helper snapshot's client ids of the link's newest stored entries
 * @returns {Result}
 */
export function shownResult({ match, queue, storedClientIds }) {
  const stored = new Set(storedClientIds);
  /** @type {Result} */
  let shown = { score: { ...(match.score ?? { home: 0, away: 0 }) }, penalties: match.penalties };
  /**
   * Per result entry before the current point: the result before it, or null when the snapshot
   * holds the entry. A queued undo without a version takes back the newest of them.
   * @type {(Result | null)[]}
   */
  const before = [];
  for (const entry of pendingEntries(queue)) {
    const { command } = entry;
    if (command.matchId !== match.id) continue;
    if (command.type === "undo") {
      if (entry.target !== undefined) continue;
      const previous = command.entryVersion === undefined ? before.pop() : undefined;
      if (stored.has(entry.clientId)) continue;
      if (previous) shown = previous;
      else if (entry.undoes?.type === "goal") {
        shown = { ...shown, score: withGoal(shown.score, entry.undoes, -1) };
      }
      continue;
    }
    if (stored.has(entry.clientId)) {
      before.push(null);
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

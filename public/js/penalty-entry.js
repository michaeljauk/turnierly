// The penalty shoot-out on the helper page, without the page. The entry shows only where the
// match needs a winner (match-rules.js) and the score is level at full time. The helper counts
// the shoot-out with +1 per side on the phone; Abpfiff sends it with the end of the match. Once
// that Abpfiff waits in the queue, the counts are what the queue sends: no counter and no second
// Abpfiff until it is sent or taken back.

import { decidingPenalties, needsWinner } from "./match-rules.js";

/** Highest count per side, as the room allows for a score. */
const MAX_COUNT = 99;
const NONE = Object.freeze({ home: 0, away: 0 });

/**
 * @typedef {{ home: number, away: number }} Score
 * @typedef {{ id: string, number: number, groupId: string | null, status: string }} PenaltyMatch
 * @typedef {{ score: Score, penalties: Score | null }} Shown The result the page shows.
 * @typedef {{ type: string, matchId: string, penalties?: Score, expectedVersion?: number }} Command
 * @typedef {{ kind: "openPenalties" } | { kind: "refuse" } | { kind: "queued" } | { kind: "confirm", penalties: Score | null, commands: Command[] }} FinishStep
 * @typedef {{ match: PenaltyMatch, shown: Shown, draft: Score | null, fullTime: boolean, finishQueued: boolean }} EntryInput
 *   `fullTime`: the helper tapped Abpfiff at a level score. `finishQueued`: an Abpfiff of the
 *   match waits in the queue (`finishQueued`).
 */

/** @param {Score} score */
const level = (score) => score.home === score.away;

/**
 * True when an Abpfiff of the match waits in the queue, sent or not.
 *
 * @param {{ command: { type: string, matchId?: string } }[]} queue
 * @param {string} matchId
 */
export function finishQueued(queue, matchId) {
  return queue.some((e) => e.command.type === "finishMatch" && e.command.matchId === matchId);
}

/**
 * The counts of the shoot-out entry, or null when the page shows none. It shows for a live match
 * that needs a winner and stands level, once full time came: the helper tapped Abpfiff
 * (`fullTime`), or a shoot-out is drafted on the phone or stored in the room. While an Abpfiff of
 * the match waits in the queue it does not show: the page shows the shoot-out the queue sends.
 *
 * @param {EntryInput} input
 * @returns {Score | null}
 */
export function penaltyEntry({ match, shown, draft, fullTime, finishQueued: queued }) {
  if (queued) return null;
  if (!needsWinner(match) || match.status !== "live" || !level(shown.score)) return null;
  if (!fullTime && !draft && !shown.penalties) return null;
  return draft ?? shown.penalties ?? NONE;
}

/**
 * The counts after a +1 or -1 on one side, between 0 and 99.
 *
 * @param {Score} counts
 * @param {"home" | "away"} side
 * @param {1 | -1} delta
 * @returns {Score}
 */
export function countPenalty(counts, side, delta) {
  return { ...counts, [side]: Math.min(MAX_COUNT, Math.max(0, counts[side] + delta)) };
}

/**
 * What Abpfiff does:
 * - "queued": an Abpfiff of the match waits in the queue already; nothing happens;
 * - "openPenalties": the match needs a winner and stands level without a shoot-out; the page
 *   shows the shoot-out entry first;
 * - "refuse": the shoot-out is level, so it names no winner;
 * - "confirm": the page asks with the full result, then sends `commands` in one go. The shoot-out
 *   is sent only when it differs from the stored one.
 *
 * @param {EntryInput & { version: number }} input
 *   `version`: the version the page holds, for the shoot-out as an absolute correction.
 * @returns {FinishStep}
 */
export function finishStep({ match, shown, draft, fullTime, finishQueued: queued, version }) {
  if (queued) return { kind: "queued" };
  const finish = { type: "finishMatch", matchId: match.id };
  const counts = penaltyEntry({ match, shown, draft, fullTime, finishQueued: false });
  if (!needsWinner(match) || !level(shown.score)) {
    return { kind: "confirm", penalties: null, commands: [finish] };
  }
  if (!counts) return { kind: "openPenalties" };
  if (!decidingPenalties(counts)) return { kind: "refuse" };
  const stored = shown.penalties;
  const same = stored !== null && stored.home === counts.home && stored.away === counts.away;
  const save = {
    type: "setPenalties",
    matchId: match.id,
    penalties: counts,
    expectedVersion: version,
  };
  return { kind: "confirm", penalties: counts, commands: same ? [finish] : [save, finish] };
}

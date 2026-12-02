// One request of the helper queue, without the page: what to send next and what the answer
// changes. helper.js runs these around its request; the tests run the same steps.

import { rememberCommand } from "./own-entries.js";
import {
  abandonEntry,
  applyAnswer,
  nextSendable,
  noteNotSent,
  requestBody,
  sentCommand,
  storedVersion,
} from "./policy.js";

/**
 * @typedef {import("./own-entries.js").Entry} Entry
 * @typedef {import("./own-entries.js").State} State
 * @typedef {import("./own-entries.js").KnownCommands} KnownCommands
 * @typedef {{ code?: string, changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number, undid?: number } | null }} Body
 */

/**
 * The next request of the queue, or null when nothing waits. The queue tries also while the
 * browser says it is offline: that hint can be wrong, and a failed try only means a retry. The
 * entry is marked as sent (`attempted`) in the returned queue before the request starts: from
 * then on the room may hold it, so taking it back needs an undo.
 *
 * @param {State} state
 * @returns {{ entry: Entry, command: Entry["command"], body: object, queue: Entry[] } | null}
 */
export function prepareSend(state) {
  const entry = state.queue[nextSendable(state.queue)];
  if (!entry) return null;
  const command = sentCommand(entry, state.entries);
  return {
    entry,
    command,
    body: requestBody(entry, command),
    queue: state.queue.map((e) => (e === entry ? { ...e, attempted: true } : e)),
  };
}

/**
 * The queue after a refused shoot-out: the Abpfiff confirmed with it (`finishStep`) leaves the
 * queue unsent, like a refused entry (`abandonEntry`). It would end the match at a result the
 * helper did not confirm; the helper looks at the room's result and taps Abpfiff again.
 *
 * @param {State} state
 * @param {string} matchId
 * @returns {State | null} null when no Abpfiff of the match waits
 */
function withoutConfirmedFinish(state, matchId) {
  const finish = state.queue.find(
    (e) => e.command.type === "finishMatch" && e.command.matchId === matchId,
  );
  if (!finish) return null;
  const next = abandonEntry(state.entries, state.queue, finish, "refused");
  return {
    ...state,
    queue: next.queue,
    entries: next.entries,
    notSent: noteNotSent(state.notSent, next.dropped),
  };
}

/**
 * The queue state after the answer (`applyAnswer` in policy.js) and the known commands: a stored
 * result entry keeps its client id and command by its version, so the undo toast and the
 * "Letzten Eintrag zurücknehmen" link can name it. `finishDropped` is true when a refused
 * shoot-out took its Abpfiff out of the queue (`withoutConfirmedFinish`).
 *
 * @param {{ state: State, known: KnownCommands, entry: Entry, command: Entry["command"], status: number, body: Body | null | undefined }} answer
 */
export function takeAnswer({ state, known, entry, command, status, body }) {
  const applied = applyAnswer(state, entry, command, status, body);
  const withoutFinish =
    applied.outcome === "refused" && command.type === "setPenalties"
      ? withoutConfirmedFinish(applied.state, command.matchId ?? "")
      : null;
  const result = withoutFinish ? { ...applied, state: withoutFinish } : applied;
  const version = result.outcome === "sent" ? storedVersion(body ?? {}) : undefined;
  const remembered =
    version === undefined || command.type === "undo"
      ? known
      : rememberCommand(known, { version, clientId: entry.clientId, command });
  return { result, known: remembered, finishDropped: withoutFinish !== null };
}

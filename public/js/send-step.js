// One request of the helper queue, without the page: what to send next and what the answer
// changes. helper.js runs these around its request; the tests run the same steps.

import { rememberCommand } from "./own-entries.js";
import { applyAnswer, nextSendable, requestBody, sentCommand, storedVersion } from "./policy.js";

/**
 * @typedef {import("./own-entries.js").Entry} Entry
 * @typedef {import("./own-entries.js").State} State
 * @typedef {import("./own-entries.js").KnownCommands} KnownCommands
 * @typedef {{ code?: string, changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number, undid?: number } | null }} Body
 */

/**
 * The next request of the queue, or null when nothing waits or the browser is offline: offline
 * no request starts, so an entry that never left the phone can still leave the queue unsent.
 * The entry is marked as sent (`attempted`) in the returned queue before the request starts.
 *
 * @param {State} state
 * @param {boolean} online `navigator.onLine`
 * @returns {{ entry: Entry, command: Entry["command"], body: object, queue: Entry[] } | null}
 */
export function prepareSend(state, online) {
  if (!online) return null;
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
 * The queue state after the answer (`applyAnswer` in policy.js) and the known commands: a stored
 * result entry keeps its client id and command by its version, so the undo toast and the
 * "Letzten Eintrag zurücknehmen" link can name it.
 *
 * @param {{ state: State, known: KnownCommands, entry: Entry, command: Entry["command"], status: number, body: Body | null | undefined }} answer
 */
export function takeAnswer({ state, known, entry, command, status, body }) {
  const result = applyAnswer(state, entry, command, status, body);
  const version = result.outcome === "sent" ? storedVersion(body ?? {}) : undefined;
  const remembered =
    version === undefined || command.type === "undo"
      ? known
      : rememberCommand(known, { version, clientId: entry.clientId, command });
  return { result, known: remembered };
}

// The newest own entry of a match and how the helper takes it back, without the page. The undo
// toast and the "Letzten Eintrag zurücknehmen" link both name one entry and take back exactly
// that one: an entry that never left the phone leaves the queue, any other entry gets an undo
// command in the queue. The room's undo rules stay as they are (policy.js, docs/api.md).

import { addEntry } from "./policy.js";

/** At most this many own result entries keep their command and client id, the newest ones. */
export const MAX_KNOWN_COMMANDS = 50;

/**
 * @typedef {{ type: string, matchId?: string, side?: "home" | "away", delta?: number, entryVersion?: number }} Command
 * @typedef {{ clientId: string, command: Command, after?: string[], target?: string, tries?: number, stuck?: boolean, attempted?: boolean, undoes?: Command }} Entry
 * @typedef {{ queue: Entry[], entries: Record<string, number[]>, discarded: Record<string, string[]>, notSent: { clientId: string, command: object }[] }} State
 * @typedef {Record<string, { clientId: string, command: Command }>} KnownCommands
 *   The client id and command of own stored entries, by version.
 * @typedef {{ clientId: string | null, version: number | null, command: Command | null, queued: Entry | null }} OwnEntry
 *   An own entry: queued (`queued` set, no version yet) or stored (`version` set). The client id
 *   and command of a stored entry are known when this phone stored it with this page.
 */

/**
 * `known` with the client id and command of an own entry the room stored at `version`. The
 * oldest go when the list is full.
 *
 * @param {KnownCommands} known
 * @param {{ version: number, clientId: string, command: Command }} entry
 * @returns {KnownCommands}
 */
export function rememberCommand(known, { version, clientId, command }) {
  /** @type {KnownCommands} */
  const next = { ...known, [version]: { clientId, command } };
  const versions = Object.keys(next)
    .map(Number)
    .sort((a, b) => a - b);
  for (const old of versions.slice(0, -MAX_KNOWN_COMMANDS)) delete next[old];
  return next;
}

/**
 * The newest own entry of the match that an undo would take back, or null: by the same count as
 * the Undo gate (`canUndo` in policy.js). A queued undo takes back the queued result entry before
 * it, else the newest stored own entry; an undo bound to a version takes back that version; an
 * undo narrowed to a discarded entry (`target`) names an entry the phone does not count.
 *
 * @param {State} state
 * @param {string} matchId
 * @param {KnownCommands} known
 * @returns {OwnEntry | null}
 */
export function newestOwnEntry(state, matchId, known) {
  /** @type {Entry[]} */
  const queued = [];
  let stored = [...(state.entries[matchId] ?? [])];
  let takenFromStored = 0;
  for (const entry of state.queue) {
    const { command } = entry;
    if (command.matchId !== matchId || entry.target !== undefined) continue;
    if (command.type !== "undo") queued.push(entry);
    else if (command.entryVersion !== undefined) {
      stored = stored.filter((v) => v !== command.entryVersion);
    } else if (queued.length > 0) queued.pop();
    else takenFromStored += 1;
  }
  const top = queued.at(-1);
  if (top) return { clientId: top.clientId, version: null, command: top.command, queued: top };
  const version = stored.at(-1 - takenFromStored);
  if (version === undefined) return null;
  const info = known[version];
  return {
    clientId: info?.clientId ?? null,
    version,
    command: info?.command ?? null,
    queued: null,
  };
}

/**
 * True when both name the same entry: the same client id, or the same stored version.
 *
 * @param {Pick<OwnEntry, "clientId" | "version">} a
 * @param {Pick<OwnEntry, "clientId" | "version">} b
 */
export function sameEntry(a, b) {
  return (
    (a.clientId !== null && a.clientId === b.clientId) ||
    (a.version !== null && a.version === b.version)
  );
}

/**
 * Takes back `target` if it is still the newest own entry of its match:
 * - an entry that never left the phone (queued, never sent) leaves the queue: "removed";
 * - any other entry gets an undo command at the end of the queue: "queued". For a stored entry
 *   the undo names its version, so a later entry of another tab is never taken back instead.
 *   The undo carries the command it takes back (`undoes`), so the page can show its effect
 *   before the answer;
 * - otherwise nothing changes: "notNewest".
 *
 * @param {State} state
 * @param {{ matchId: string, target: Pick<OwnEntry, "clientId" | "version" | "command">, known: KnownCommands, clientId: string }} request
 *   `clientId` is for the undo command.
 * @returns {{ state: State, outcome: "removed" | "queued" | "notNewest" }}
 */
export function takeBack(state, { matchId, target, known, clientId }) {
  const newest = newestOwnEntry(state, matchId, known);
  if (!newest || !sameEntry(newest, target)) return { state, outcome: "notNewest" };
  const { queued } = newest;
  if (queued && !queued.attempted) {
    return {
      state: { ...state, queue: state.queue.filter((e) => e !== queued) },
      outcome: "removed",
    };
  }
  const undo =
    newest.version === null
      ? { type: "undo", matchId }
      : { type: "undo", matchId, entryVersion: newest.version };
  const next = addEntry(state, clientId, undo);
  if (!next) return { state, outcome: "notNewest" };
  const undoes = newest.command ?? target.command;
  if (!undoes) return { state: next, outcome: "queued" };
  const queue = next.queue.map((e) => (e.clientId === clientId ? { ...e, undoes } : e));
  return { state: { ...next, queue }, outcome: "queued" };
}

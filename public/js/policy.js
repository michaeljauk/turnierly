// Small rules without DOM access, so tests can import them: the login redirect target and how
// the helper queue treats a refused entry.

/**
 * The path to go to after a login, or null. `next` comes from the URL, so it must stay on this
 * site: the URL parser decides, not a prefix check (`/\evil.example` and `/<tab>/evil.example`
 * start with one slash, yet a browser reads both as another host).
 *
 * The parsed path must not start with `//` either: the parser removes dot segments and keeps the
 * empty segment behind them, so `/.//evil.example` has the path `//evil.example`, and a browser
 * reads that path as another host. A backslash in the decoded path is refused for the same reason.
 * @param {string | null | undefined} next
 * @param {string} origin `location.origin`
 * @returns {string | null}
 */
export function safeNextPath(next, origin) {
  if (!next) return null;
  let url;
  let decoded;
  try {
    url = new URL(next, origin);
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (url.pathname.startsWith("//") || decoded.startsWith("//") || decoded.includes("\\")) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Answers after which the helper queue keeps the entry and sends it again later: no network,
 * a server error, rate limits, and a tournament that does not load right now. Every other
 * refusal is final: sending the same entry again gets the same answer.
 */
const TRANSIENT_STATUS = new Set([0, 408, 425, 429]);
const TRANSIENT_CODES = new Set(["stateInvalid"]);

/**
 * Answers that end the helper link: every queued entry is refused from now on.
 */
const LINK_GONE_CODES = new Set(["linkInvalid", "linkRevoked"]);

/**
 * What the helper queue does with an answer to its first entry.
 * @param {number} status HTTP status, 0 without network
 * @param {string | undefined} code `code` of the answer body
 * @returns {"sent" | "retry" | "linkGone" | "refused"}
 */
export function queueOutcome(status, code) {
  if (status === 200) return "sent";
  if (TRANSIENT_STATUS.has(status) || status >= 500) return "retry";
  if (code !== undefined && TRANSIENT_CODES.has(code)) return "retry";
  if (code !== undefined && LINK_GONE_CODES.has(code)) return "linkGone";
  return "refused";
}

/**
 * Wait before the next try: 2 s, doubled per failed try, at most 60 s, plus up to 1 s jitter so
 * that many phones do not retry at the same moment.
 * @param {number} attempt failed tries in a row, from 0
 * @param {number} [random] a value in [0, 1), for tests
 */
export function retryDelay(attempt, random = Math.random()) {
  return Math.min(60_000, 2000 * 2 ** Math.max(0, attempt)) + Math.floor(random * 1000);
}

/**
 * Server errors (5xx) that one entry may get before the queue stops sending it. The entry then
 * stays in the queue as "not sent" until the helper sends it again or discards it.
 */
export const MAX_SERVER_TRIES = 8;

/**
 * True when a retry answer counts toward `MAX_SERVER_TRIES`: a server error. No network, rate
 * limits and a tournament that waits for the organiser's repair (`stateInvalid`) do not count:
 * the queue keeps trying those.
 * @param {number} status
 * @param {string | undefined} code
 */
export function countsAsServerError(status, code) {
  return status >= 500 && code !== "stateInvalid";
}

/**
 * Index of the entry the queue sends next, or -1. An entry the queue gave up on (`stuck`) waits
 * for the helper, and the later entries of its match wait behind it, so they keep their order.
 * Entries of other matches go on.
 * @param {{ command: { matchId?: string }, stuck?: boolean }[]} queue
 * @returns {number}
 */
export function nextSendable(queue) {
  const [first] = pendingEntries(queue);
  return first === undefined ? -1 : queue.indexOf(first);
}

/** At most this many client ids go into `after`, the newest ones. The room allows the same. */
export const MAX_AFTER = 100;

/**
 * Client ids of the entries that wait before a new entry of the same match. They go with the
 * entry as `after`: the room does not count these entries as a conflict for an absolute
 * correction, because the helper entered the correction after them.
 * @param {{ clientId: string, command: { matchId?: string } }[]} queue
 * @param {string} matchId
 * @returns {string[]}
 */
export function earlierEntries(queue, matchId) {
  return queue
    .filter((e) => e.command.matchId === matchId)
    .map((e) => e.clientId)
    .slice(-MAX_AFTER);
}

/**
 * A new queue entry: the command, its client id and `after`, the client ids of this phone's
 * entries of its match that it has no answer for: the entries that wait before it in the queue
 * and the entries the helper discarded (`discarded`, see `noteDiscarded`). The room excuses those
 * entries, and only those, when it checks an absolute correction or an undo for later changes
 * of the match.
 * @template {{ matchId?: string }} C
 * @param {{ clientId: string, command: { matchId?: string } }[]} queue the queue before the entry
 * @param {string} clientId
 * @param {C} command
 * @param {Record<string, string[]>} [discarded] client ids of discarded entries per match
 * @returns {{ clientId: string, command: C, after: string[] }}
 */
export function queueEntry(queue, clientId, command, discarded = {}) {
  const matchId = command.matchId ?? "";
  const after = [...(discarded[matchId] ?? []), ...earlierEntries(queue, matchId)];
  return { clientId, command, after: after.slice(-MAX_AFTER) };
}

/**
 * The helper keeps the versions of this phone's own result entries per match, newest last
 * (`entries`). An undo names the newest one (`outgoing`), so it takes back only an entry of this
 * phone: the room refuses a helper undo that names no entry of the phone.
 */
export const MAX_OWN_ENTRIES = 50;

/**
 * Key in `entries` for the versions of own entries that the room reported as taken back
 * (`undid`), newest last. Versions count for the whole tournament, so one list serves every
 * match. Two tabs of one phone share `entries`: a tab whose answer to an entry arrives after the
 * other tab undid that entry finds the version here and does not remember it again. Match ids
 * always contain a `-`, this key does not.
 */
export const UNDONE_KEY = "#undone";

/**
 * `entries` with `version` added as the newest own entry of the match. A version that is already
 * in the list (two tabs got an answer for one entry) or that an undo took back stays out.
 * @param {Record<string, number[]>} entries
 * @param {string} matchId
 * @param {number} version
 * @returns {Record<string, number[]>}
 */
export function rememberEntry(entries, matchId, version) {
  const known = entries[matchId] ?? [];
  if (known.includes(version) || (entries[UNDONE_KEY] ?? []).includes(version)) return entries;
  const list = [...known, version].slice(-MAX_OWN_ENTRIES);
  return { ...entries, [matchId]: list };
}

/**
 * `entries` with `version` in the list of taken-back versions (`UNDONE_KEY`).
 * @param {Record<string, number[]>} entries
 * @param {number} version
 * @returns {Record<string, number[]>}
 */
function rememberUndone(entries, version) {
  const list = entries[UNDONE_KEY] ?? [];
  if (list.includes(version)) return entries;
  return { ...entries, [UNDONE_KEY]: [...list, version].slice(-MAX_OWN_ENTRIES) };
}

/**
 * `entries` without the entry an undo took back. `undid` is the version the room reported; it
 * may be an entry the phone has no version of (a discarded entry the room did store): then the
 * list stays. Without `undid` the newest entry goes.
 * @param {Record<string, number[]>} entries
 * @param {string} matchId
 * @param {number} [undid]
 * @returns {Record<string, number[]>}
 */
export function forgetEntry(entries, matchId, undid) {
  const list = entries[matchId] ?? [];
  const next = typeof undid === "number" ? list.filter((v) => v !== undid) : list.slice(0, -1);
  return { ...entries, [matchId]: next };
}

/**
 * The command as it leaves: an undo gets the version of this phone's newest entry of the match.
 * Without one it leaves without a version, and the room refuses it unless its `after` names the
 * newest entry.
 * @template {{ type: string, matchId?: string, entryVersion?: number }} C
 * @param {C} command
 * @param {Record<string, number[]>} entries
 * @returns {C}
 */
export function outgoing(command, entries) {
  if (command.type !== "undo" || command.entryVersion !== undefined) return command;
  const last = (entries[command.matchId ?? ""] ?? []).at(-1);
  return last === undefined ? command : { ...command, entryVersion: last };
}

/**
 * `entries` after a stored answer (status 200) to `command`. A result entry adds its version; a
 * resend of a stored entry answers `data.duplicate` with the version the entry got. An undo
 * removes the entry it took back (`data.undid`) and keeps its version under `UNDONE_KEY`, so a
 * late answer to that entry in another tab does not add it again.
 * @param {Record<string, number[]>} entries
 * @param {{ type: string, matchId?: string }} command the command as it left (`outgoing`)
 * @param {{ changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number, undid?: number } | null }} body
 * @returns {Record<string, number[]>}
 */
export function recordAnswer(entries, command, body) {
  const version = storedVersion(body);
  if (version === undefined) return entries;
  const matchId = command.matchId ?? "";
  if (command.type !== "undo") return rememberEntry(entries, matchId, version);
  const undid = body.data?.undid;
  const next = forgetEntry(entries, matchId, undid);
  return typeof undid === "number" ? rememberUndone(next, undid) : next;
}

/**
 * The version a stored answer gave its entry, or undefined: a new entry (`changed`) answers its
 * version, a resend of a stored entry (`data.duplicate`) the version the entry got.
 * @param {{ changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number } | null }} body
 * @returns {number | undefined}
 */
function storedVersion(body) {
  const duplicate = body.data?.duplicate === true;
  const version = duplicate ? body.data?.version : body.version;
  return (body.changed || duplicate) && typeof version === "number" ? version : undefined;
}

/** At most this many client ids stay in `ids` (`recordClientId`), the newest versions. */
export const MAX_CLIENT_IDS = 200;

/**
 * `ids` after a stored answer to a result entry: the client id of the entry under its version.
 * The phone needs it when the helper discards an undo (`discardEntry`).
 * @param {Record<string, string>} ids client ids of own result entries by version
 * @param {string} clientId
 * @param {{ type: string }} command
 * @param {{ changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number, undid?: number } | null }} body
 * @returns {Record<string, string>}
 */
export function recordClientId(ids, clientId, command, body) {
  const version = storedVersion(body);
  if (command.type === "undo" || version === undefined) return ids;
  const next = { ...ids, [version]: clientId };
  const versions = Object.keys(next)
    .map(Number)
    .sort((a, b) => a - b);
  for (const old of versions.slice(0, -MAX_CLIENT_IDS)) delete next[old];
  return next;
}

/**
 * `discarded` with the client id of an entry the helper discarded ("Verwerfen"). The queue gave
 * up on it after server errors, so the room may have stored it or not. The phone never learns
 * its version and does not remember it in `entries`; later entries of the match name its client
 * id in `after` (`queueEntry`), so a stored discarded entry does not make the phone's next undo
 * or correction stale.
 * @param {Record<string, string[]>} discarded
 * @param {{ clientId: string, command: { matchId?: string } }} entry
 * @returns {Record<string, string[]>}
 */
export function noteDiscarded(discarded, entry) {
  const matchId = entry.command.matchId ?? "";
  const list = [...(discarded[matchId] ?? []), entry.clientId].slice(-MAX_AFTER);
  return { ...discarded, [matchId]: list };
}

/**
 * `entries` and `discarded` after the helper discarded `entry` (`noteDiscarded`). A discarded
 * undo may have been stored, so the phone no longer knows whether its newest entry of the match
 * is still in force. That entry leaves `entries`, and its client id (from `ids`) joins
 * `discarded`: the next undo names the entry before it as `entryVersion` and the uncertain entry
 * in `after`, so the room takes back whichever of the two is the newest. Without a known client
 * id the room refuses that undo with `undoStale` when the discarded undo was not stored.
 * @param {Record<string, number[]>} entries
 * @param {Record<string, string[]>} discarded
 * @param {Record<string, string>} ids
 * @param {{ clientId: string, command: { type: string, matchId?: string } }} entry
 * @returns {{ entries: Record<string, number[]>, discarded: Record<string, string[]> }}
 */
export function discardEntry(entries, discarded, ids, entry) {
  const noted = noteDiscarded(discarded, entry);
  const matchId = entry.command.matchId ?? "";
  const list = entries[matchId] ?? [];
  const newest = list.at(-1);
  if (entry.command.type !== "undo" || newest === undefined) {
    return { entries, discarded: noted };
  }
  const clientId = ids[newest];
  return {
    entries: { ...entries, [matchId]: list.slice(0, -1) },
    discarded:
      clientId === undefined ? noted : noteDiscarded(noted, { clientId, command: entry.command }),
  };
}

/**
 * True when an undo of the match can name an entry of this phone: own entries with a known
 * version, plus result entries in the queue (their version comes with the answer), minus the
 * undos already in the queue.
 * @param {Record<string, number[]>} entries
 * @param {{ command: { type: string, matchId?: string } }[]} queue
 * @param {string} matchId
 */
export function canUndo(entries, queue, matchId) {
  let own = (entries[matchId] ?? []).length;
  for (const { command } of queue) {
    if (command.matchId !== matchId) continue;
    own += command.type === "undo" ? -1 : 1;
  }
  return own > 0;
}

/**
 * The request body of a queue entry: the command as it leaves (`command`, e.g. an undo with the
 * version of its entry), its client id and its `after` list when that is not empty.
 * @template {object} C
 * @param {{ clientId: string, after?: string[] }} entry
 * @param {C} command
 */
export function requestBody(entry, command) {
  const after = entry.after ?? [];
  return { ...command, clientId: entry.clientId, ...(after.length > 0 ? { after } : {}) };
}

/**
 * Entries the queue still sends on its own: not given up on (`stuck`) and not waiting behind an
 * entry of their match that the queue gave up on. The shown score, the queued tag of a match
 * card and the queued count in the header count only these. The stuck entries and the entries
 * behind them are listed in the "not sent" block instead.
 * @template {{ command: { matchId?: string }, stuck?: boolean }} E
 * @param {E[]} queue
 * @returns {E[]}
 */
export function pendingEntries(queue) {
  const blocked = new Set();
  const pending = [];
  for (const entry of queue) {
    const matchId = entry.command.matchId;
    if (entry.stuck) blocked.add(matchId);
    else if (!blocked.has(matchId)) pending.push(entry);
  }
  return pending;
}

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
  // No sign-in route and no API: a link from another site could otherwise make this page start
  // an invite or a link flow after the login.
  if (/^\/(auth|api)(\/|$)/i.test(decoded)) return null;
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

/** The wait after the first failed try, in milliseconds. */
const RETRY_FIRST_MS = 2000;
/** The longest wait between two tries, in milliseconds. */
const RETRY_MAX_MS = 60_000;
/** Random time added to a wait, so that many phones do not retry at the same moment. */
const RETRY_JITTER_MS = 1000;

/**
 * Wait before the next try: 2 s, doubled per failed try, at most 60 s, plus up to 1 s jitter so
 * that many phones do not retry at the same moment.
 * @param {number} attempt failed tries in a row, from 0
 * @param {number} [random] a value in [0, 1), for tests
 */
export function retryDelay(attempt, random = Math.random()) {
  const backoff = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.max(0, attempt));
  return backoff + Math.floor(random * RETRY_JITTER_MS);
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
 * The helper keeps the versions of this phone's own result entries per match, sorted by version,
 * so the last one is always the newest (`entries`, see `rememberEntry`). Answers may arrive out of
 * order (a late answer from another tab), so the list is not kept in arrival order. An undo names
 * the newest one (`outgoing`), so it takes back only an entry of this phone: the room refuses a
 * helper undo that names no entry of the phone.
 */
export const MAX_OWN_ENTRIES = 50;

/**
 * Key in `entries` for the versions of own entries that the phone no longer counts as its own,
 * newest last: the entries the room reported as taken back (`undid`) and the entries the phone
 * forgot after a discarded or refused undo (`abandonUndo`, `abandonEntry`). Versions count for
 * the whole tournament, so one list serves every match, bounded by `MAX_UNDONE`. Two tabs of one phone share `entries`: a tab whose
 * answer to an entry arrives after the other tab undid or forgot that entry finds the version
 * here and does not remember it again. Match ids always contain a `-`, this key does not.
 */
export const UNDONE_KEY = "#undone";

/**
 * At most this many versions stay under `UNDONE_KEY`, the newest ones. A tournament day has a
 * few hundred commands on one phone at most, and a version leaves the list only when this many
 * newer ones came after it: by then no late answer for it is open.
 */
export const MAX_UNDONE = 200;

/**
 * `entries` with `version` added as an own entry of the match, at its place by version: the list
 * stays sorted, so its last item is the newest own entry even when an older entry's answer
 * arrives late. A version that is already in the list (two tabs got an answer for one entry), that
 * an undo took back or that the phone forgot (`UNDONE_KEY`) stays out. When the list is full, the
 * oldest versions go.
 * @param {Record<string, number[]>} entries
 * @param {string} matchId
 * @param {number} version
 * @returns {Record<string, number[]>}
 */
export function rememberEntry(entries, matchId, version) {
  const known = entries[matchId] ?? [];
  if (known.includes(version) || (entries[UNDONE_KEY] ?? []).includes(version)) return entries;
  const list = [...known, version].sort((a, b) => a - b).slice(-MAX_OWN_ENTRIES);
  return { ...entries, [matchId]: list };
}

/**
 * `entries` as loaded from storage, with each match's list sorted by version (`rememberEntry`
 * keeps it so). A list that an older page stored in arrival order would make `outgoing` and
 * `forgetEntry` read a wrong newest entry. Lists that are sorted already stay the same objects;
 * when all are, `entries` itself is returned. The `UNDONE_KEY` list keeps its order.
 * @param {Record<string, number[]>} entries
 * @returns {Record<string, number[]>}
 */
export function normaliseEntries(entries) {
  if (!entries || typeof entries !== "object") return entries;
  let next = entries;
  for (const [key, list] of Object.entries(entries)) {
    if (key === UNDONE_KEY || !Array.isArray(list)) continue;
    if (list.every((v, i) => i === 0 || list[i - 1] < v)) continue;
    const sorted = [...new Set(list)].sort((a, b) => a - b).slice(-MAX_OWN_ENTRIES);
    next = { ...next, [key]: sorted };
  }
  return next;
}

/**
 * The store of the own entries (`entries`) that helper.js reads and writes: every read sorts the
 * lists (`normaliseEntries`), so each reader of the stored lists (the queue state, `sentCommand`,
 * the Undo button) sees them sorted. Writes go through unchanged.
 * @template {{ load: () => Record<string, number[]>, save: (value: Record<string, number[]>) => void }} S
 * @param {S} store
 * @returns {{ load: () => Record<string, number[]>, save: (value: Record<string, number[]>) => void }}
 */
export function sortedEntriesStore(store) {
  return {
    load: () => normaliseEntries(store.load()),
    save: (value) => store.save(value),
  };
}

/**
 * `entries` with `version` in the list of versions the phone no longer counts (`UNDONE_KEY`).
 * @param {Record<string, number[]>} entries
 * @param {number} version
 * @returns {Record<string, number[]>}
 */
function rememberUndone(entries, version) {
  const list = entries[UNDONE_KEY] ?? [];
  if (list.includes(version)) return entries;
  return { ...entries, [UNDONE_KEY]: [...list, version].slice(-MAX_UNDONE) };
}

/**
 * `entries` without the entry an undo took back. `undid` is the version the room reported; it
 * may be an entry the phone has no version of (a discarded entry the room did store): then the
 * list stays. Without `undid` the newest entry goes (the last item, see `rememberEntry`).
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
 * The command as it leaves: an undo gets the version of this phone's newest entry of the match,
 * the last item of the sorted list (`rememberEntry`). Without one it leaves without a version, and the room refuses it unless its `after` names the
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
 * The command of a queue entry as it leaves. An undo with a `target` (see `abandonEntry`) leaves
 * without a version: its `after` names only the discarded entry it is meant to take back, so the
 * room takes back that entry when it is the newest of the match and refuses the undo otherwise.
 * Every other entry leaves as `outgoing` builds it.
 * @template {{ type: string, matchId?: string, entryVersion?: number }} C
 * @param {{ command: C, target?: string }} entry
 * @param {Record<string, number[]>} entries
 * @returns {C}
 */
export function sentCommand(entry, entries) {
  return entry.target === undefined ? outgoing(entry.command, entries) : entry.command;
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
export function storedVersion(body) {
  const duplicate = body.data?.duplicate === true;
  const version = duplicate ? body.data?.version : body.version;
  return (body.changed || duplicate) && typeof version === "number" ? version : undefined;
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
 * `entries` without the own entries of the match: their versions go under `UNDONE_KEY`, so a
 * late answer in another tab does not bring one back.
 * @param {Record<string, number[]>} entries
 * @param {string} matchId
 * @returns {Record<string, number[]>}
 */
function forgetMatch(entries, matchId) {
  let next = { ...entries, [matchId]: [] };
  for (const version of entries[matchId] ?? []) next = rememberUndone(next, version);
  return next;
}

/**
 * The queued undos of the match behind `queue[start]` that no queued result entry between
 * covers. Each queued result entry of the match covers the first undo behind it that no other
 * entry covers yet, as the room takes back the newest entry first. An undo already bound to one
 * entry is skipped: it neither rests on `queue[start]` nor uses up a result entry. Bound are an
 * undo narrowed to a discarded entry (`target`, see `abandonEntry`) and an undo released to that
 * entry's stored version (`entryVersion` on its command, see `releaseTarget`).
 * @template {{ command: { type: string, matchId?: string, entryVersion?: number }, target?: string }} E
 * @param {E[]} queue
 * @param {number} start
 * @returns {E[]}
 */
function uncoveredUndos(queue, start) {
  const matchId = queue[start]?.command.matchId;
  const uncovered = [];
  let own = 0;
  for (const e of queue.slice(start + 1)) {
    if (e.command.matchId !== matchId || boundUndo(e)) continue;
    if (e.command.type !== "undo") own += 1;
    else if (own > 0) own -= 1;
    else uncovered.push(e);
  }
  return uncovered;
}

/**
 * True for a queued undo that is bound to one entry: narrowed to a discarded entry (`target`) or
 * released to that entry's stored version (`entryVersion` on the command, `releaseTarget`).
 * @param {{ command: { type: string, entryVersion?: number }, target?: string }} e
 */
function boundUndo(e) {
  return (
    e.target !== undefined || (e.command.type === "undo" && e.command.entryVersion !== undefined)
  );
}

/**
 * The phone's bookkeeping after an undo that the helper discarded or that the room refused for
 * good. A discarded undo may have been stored or not, and a refused undo shows that the phone's
 * idea of its newest entry was wrong. The phone does not guess which own entry of the match is
 * still in force: it forgets all of them (`forgetMatch`). The undo button of the match stays off
 * until the phone has a new own entry of the match (`canUndo`). The queued undos of the match
 * behind `entry` that no newer queued result entry of the match covers rested on the forgotten
 * entries: they leave the queue unsent (`dropped`). An undo bound to one entry (`boundUndo`)
 * stays: it names its entry itself. Entries of other matches stay as they are.
 *
 * If `entry` is no longer in the queue, another tab of the phone already handled it (its answer
 * or its discard): nothing changes, so a late answer or a stale button in this tab does not
 * forget an entry or drop an undo that the other tab already counted.
 * @template {{ clientId: string, command: { type: string, matchId?: string } }} E
 * @param {Record<string, number[]>} entries
 * @param {E[]} queue the shared queue
 * @param {E} entry the undo
 * @returns {{ entries: Record<string, number[]>, queue: E[], dropped: E[] }}
 */
export function abandonUndo(entries, queue, entry) {
  const start = queue.findIndex((e) => e.clientId === entry.clientId);
  if (start < 0) return { entries, queue, dropped: [] };
  const dropped = uncoveredUndos(queue, start);
  return {
    entries: forgetMatch(entries, entry.command.matchId ?? ""),
    queue: queue.filter((e) => e !== queue[start] && !dropped.includes(e)),
    dropped,
  };
}

/**
 * The phone's bookkeeping after a result entry (not an undo) that the helper discarded
 * (`how` "discarded") or that the room refused for good (`how` "refused"). The entry leaves the
 * queue. When no queued undo of the match rests on it, nothing else changes. An undo rests on it
 * when it waits behind it and no newer queued result entry of the match covers it
 * (`uncoveredUndos`; an undo bound to one entry, `boundUndo`, never rests on it): the helper
 * meant to take back this entry, not the confirmed one before it. Then the phone forgets its own entries of the match, as after a discarded undo
 * (`abandonUndo`), and:
 * - discarded: the room may have stored the entry. The first undo that rests on it stays, with
 *   `target` set to the entry's client id and `after` naming only that client id. It leaves
 *   without a version (`sentCommand`), so the room takes back the entry when it stored it and it
 *   is still the newest of the match, and refuses the undo otherwise. The further undos rested
 *   on forgotten entries: they leave the queue unsent (`dropped`).
 * - refused: the room did not store the entry, so there is nothing to take back. Every undo that
 *   rests on it leaves the queue unsent (`dropped`).
 *
 * If `entry` is no longer in the queue, another tab already handled it: nothing changes.
 * @template {{ clientId: string, command: { type: string, matchId?: string }, after?: string[], target?: string }} E
 * @param {Record<string, number[]>} entries
 * @param {E[]} queue the shared queue
 * @param {E} entry the result entry
 * @param {"discarded" | "refused"} how
 * @returns {{ entries: Record<string, number[]>, queue: E[], dropped: E[] }}
 */
export function abandonEntry(entries, queue, entry, how) {
  const start = queue.findIndex((e) => e.clientId === entry.clientId);
  if (start < 0) return { entries, queue, dropped: [] };
  const resting = uncoveredUndos(queue, start);
  const rest = queue.filter((e) => e !== queue[start]);
  if (resting.length === 0) return { entries, queue: rest, dropped: [] };
  const kept = how === "discarded" ? resting[0] : undefined;
  const dropped = resting.filter((e) => e !== kept);
  return {
    entries: forgetMatch(entries, entry.command.matchId ?? ""),
    queue: rest
      .filter((e) => !dropped.includes(e))
      .map((e) => (e === kept ? { ...e, after: [entry.clientId], target: entry.clientId } : e)),
    dropped,
  };
}

/**
 * True when an undo of the match can name an entry of this phone: own entries with a known
 * version, plus result entries in the queue (their version comes with the answer), minus the
 * undos already in the queue. An undo narrowed to a discarded entry (`target`) names that entry,
 * not one of these, so it does not count. Once a stored answer for that entry arrives (another
 * tab's late answer), the undo is bound to the entry's version (`releaseTarget`): it counts while
 * that version is an own entry, and no longer once the phone forgot it.
 * @param {Record<string, number[]>} entries
 * @param {{ command: { type: string, matchId?: string, entryVersion?: number }, target?: string }[]} queue
 * @param {string} matchId
 */
export function canUndo(entries, queue, matchId) {
  const known = entries[matchId] ?? [];
  let own = known.length;
  for (const { command, target } of queue) {
    if (command.matchId !== matchId || target !== undefined) continue;
    if (command.type !== "undo") own += 1;
    else if (command.entryVersion === undefined || known.includes(command.entryVersion)) own -= 1;
  }
  return own > 0;
}

/**
 * The request body of a queue entry: the command as it leaves (`command`, e.g. an undo with the
 * version of its entry), its client id and its `after` list when that is not empty. An undo
 * without a version names its entry only through `after`, so only an undo narrowed to a
 * discarded entry (`target`, whose `after` names only that entry) sends `after` then. Any other
 * undo without a version leaves without `after`: its `after` may name a discarded entry that the
 * helper did not mean, and the room refuses the undo instead of taking that entry back.
 * @template {{ type?: string, entryVersion?: number }} C
 * @param {{ clientId: string, after?: string[], target?: string }} entry
 * @param {C} command
 */
export function requestBody(entry, command) {
  const unnamed =
    command.type === "undo" && command.entryVersion === undefined && entry.target === undefined;
  const after = unnamed ? [] : (entry.after ?? []);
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

/** At most this many entries stay in the "not sent" list of the helper page, the newest ones. */
export const MAX_NOT_SENT = 20;

/**
 * The "not sent" list with `dropped` added: the entries that left the queue unsent because they
 * rested on a discarded or refused entry (`abandonUndo`, `abandonEntry`). The list keeps the
 * client id and the command of each entry, newest last, each entry once, at most
 * `MAX_NOT_SENT`. It stays until the helper closes it, so a later notice does not hide it.
 * @template {{ clientId: string, command: object }} E
 * @param {{ clientId: string, command: object }[]} list
 * @param {E[]} dropped
 * @returns {{ clientId: string, command: object }[]}
 */
export function noteNotSent(list, dropped) {
  if (dropped.length === 0) return list;
  const ids = new Set(dropped.map((e) => e.clientId));
  const added = dropped.map(({ clientId, command }) => ({ clientId, command }));
  return [...list.filter((e) => !ids.has(e.clientId)), ...added].slice(-MAX_NOT_SENT);
}

/**
 * The helper queue's stored state. Two tabs of one phone share it through localStorage.
 * - `queue`: the entries to send, in order.
 * - `entries`: versions of own entries per match (see `recordAnswer`).
 * - `discarded`: client ids of discarded entries per match (see `noteDiscarded`).
 * - `notSent`: the "not sent" list (see `noteNotSent`).
 * @typedef {{ clientId: string, command: { type: string, matchId?: string }, after?: string[], target?: string, tries?: number, stuck?: boolean }} QueueEntry
 * @typedef {{ clientId: string, command: object }} NotSentEntry
 * @typedef {{ queue: QueueEntry[], entries: Record<string, number[]>, discarded: Record<string, string[]>, notSent: NotSentEntry[] }} QueueState
 */

/**
 * The queue after a stored undo answer reported that the room took back the entry with version
 * `undid`: a queued undo bound to that version (`entryVersion` on its command, see
 * `releaseTarget`) loses the version again. Its entry is gone, so the room would refuse it as
 * stale. Unbound, it leaves as `outgoing` builds it: it names the newest own entry left, as any
 * other undo of the match, and counts as one for the Undo button (`canUndo`) and for
 * `uncoveredUndos`. It still names only an own entry, and the room checks the version or `after`.
 * @template {{ command: { type: string, entryVersion?: number } }} E
 * @param {E[]} queue
 * @param {number} undid
 * @returns {E[]}
 */
function unbindUndone(queue, undid) {
  const bound = (e) => e.command.type === "undo" && e.command.entryVersion === undid;
  if (!queue.some(bound)) return queue;
  return queue.map((e) => {
    if (!bound(e)) return e;
    const { entryVersion: _version, ...command } = e.command;
    return /** @type {E} */ ({ ...e, command });
  });
}

/**
 * The queue after a stored answer recorded `version` for the result entry `clientId` as an own
 * entry: an undo narrowed to that entry (`target`, see `abandonEntry`) loses its `target` and
 * keeps the entry's version as `entryVersion` on its command. The entry is now a known own
 * entry, so the undo counts against the own entries for the Undo button (`canUndo`) and leaves
 * with that version (`outgoing` keeps it). The undo stays bound to that entry: a later discard or
 * refusal of another entry of the match neither drops it nor counts it as resting there
 * (`uncoveredUndos`), and the room takes back only the entry with that version. A late answer
 * from another tab gets here: the entry left this queue when the helper discarded it.
 * @template {{ command: object, target?: string }} E
 * @param {E[]} queue
 * @param {string} clientId
 * @param {number} version
 * @returns {E[]}
 */
function releaseTarget(queue, clientId, version) {
  if (!queue.some((e) => e.target === clientId)) return queue;
  return queue.map((e) => {
    if (e.target !== clientId) return e;
    const { target: _target, ...rest } = e;
    return /** @type {E} */ ({ ...rest, command: { ...rest.command, entryVersion: version } });
  });
}

/**
 * The queue after a late stored answer added `version` to the own entries of the match: the
 * entry had left this queue already (the helper discarded it, and another tab's request for it
 * reached the room). That version may be newer than the entries the queued undos of the match
 * were meant for, because the helper pressed them before the answer came. So each queued undo of
 * the match that is not bound yet (`boundUndo`) and that no queued result entry covers is bound
 * to the version it named before the answer (`entryVersion` on its command): the first one to
 * the newest own entry in `known`, the next one to the entry before, and so on, without the
 * versions that bound undos name already. An undo for which no version is left stays as it is.
 * The late version thus never becomes the entry such an undo takes back. While the late entry is
 * newer, the room refuses the bound undo (`undoNotNewest`), and the page treats that as any
 * refused undo (`abandonUndo`).
 * @template {{ command: { type: string, matchId?: string, entryVersion?: number }, target?: string }} E
 * @param {E[]} queue
 * @param {number[]} known own entries of the match before the answer, sorted by version
 * @param {string} matchId
 * @returns {E[]}
 */
function keepNamedVersions(queue, known, matchId) {
  const ofMatch = queue.filter((e) => e.command.matchId === matchId);
  const taken = new Set(ofMatch.filter(boundUndo).map((e) => e.command.entryVersion));
  const free = known.filter((v) => !taken.has(v));
  const binds = new Map();
  let own = 0;
  for (const e of ofMatch) {
    if (boundUndo(e)) continue;
    if (e.command.type !== "undo") own += 1;
    else if (own > 0) own -= 1;
    else {
      const version = free.at(-1 - binds.size);
      if (version === undefined) break;
      binds.set(e, version);
    }
  }
  if (binds.size === 0) return queue;
  return queue.map((e) => {
    const version = binds.get(e);
    if (version === undefined) return e;
    return /** @type {E} */ ({ ...e, command: { ...e.command, entryVersion: version } });
  });
}

/**
 * The queue state after the answer to `entry`, sent as `command` (`sentCommand`). Pass the state
 * as stored now, not as it was before the request: another tab may have changed it meanwhile.
 * - "sent": the entry leaves the queue, `entries` records the answer (`recordAnswer`). When it
 *   records the version of a result entry, an undo narrowed to that entry is bound to that
 *   version instead (`releaseTarget`). When that entry had left this queue already (a late
 *   answer from another tab), the other queued undos of the match keep the entries they named
 *   (`keepNamedVersions`). When an undo took back an entry (`data.undid`), a queued undo bound to
 *   that version is unbound again (`unbindUndone`).
 * - "retry": the entry stays. A server error (`countsAsServerError`) counts one try; at
 *   `MAX_SERVER_TRIES` the queue gives up on the entry (`stuck`) until the helper sends it again
 *   or discards it. The other retry answers do not count.
 * - "linkGone": the link no longer works, the whole queue goes (`gone`).
 * - "refused": the entry leaves the queue unsent. A refused undo runs `abandonUndo`, a refused
 *   result entry `abandonEntry`; the undos that rested on it go to the "not sent" list.
 * @param {QueueState} state
 * @param {QueueEntry} entry
 * @param {{ type: string, matchId?: string }} command
 * @param {number} status HTTP status, 0 without network
 * @param {{ code?: string, changed?: boolean, version?: number, data?: { duplicate?: boolean, version?: number, undid?: number } | null } | null | undefined} body
 * @returns {{ state: QueueState, outcome: "sent" | "retry" | "linkGone" | "refused", stuck: boolean, dropped: QueueEntry[], gone: QueueEntry[] }}
 */
export function applyAnswer(state, entry, command, status, body) {
  const code = body?.code;
  const outcome = queueOutcome(status, code);
  const result = { state, outcome, stuck: false, dropped: [], gone: [] };
  if (outcome === "retry") {
    const current = state.queue.find((e) => e.clientId === entry.clientId);
    if (!current || !countsAsServerError(status, code)) return result;
    const tries = (current.tries ?? 0) + 1;
    const stuck = tries >= MAX_SERVER_TRIES;
    const fields = stuck ? { tries, stuck } : { tries };
    const queue = state.queue.map((e) => (e === current ? { ...e, ...fields } : e));
    return { ...result, state: { ...state, queue }, stuck };
  }
  if (outcome === "linkGone") {
    return { ...result, state: { ...state, queue: [] }, gone: state.queue };
  }
  if (outcome === "sent") {
    const rest = state.queue.filter((e) => e.clientId !== entry.clientId);
    const entries = recordAnswer(state.entries, command, body ?? {});
    const version = storedVersion(body ?? {});
    const stored = command.type !== "undo" && entries !== state.entries && version !== undefined;
    const undid = command.type === "undo" && version !== undefined ? body?.data?.undid : undefined;
    let queue = stored ? releaseTarget(rest, entry.clientId, version) : rest;
    const late = stored && rest.length === state.queue.length;
    if (late) {
      const matchId = command.matchId ?? "";
      queue = keepNamedVersions(queue, state.entries[matchId] ?? [], matchId);
    }
    if (typeof undid === "number") queue = unbindUndone(queue, undid);
    return { ...result, state: { ...state, queue, entries } };
  }
  const next =
    command.type === "undo"
      ? abandonUndo(state.entries, state.queue, entry)
      : abandonEntry(state.entries, state.queue, entry, "refused");
  return {
    ...result,
    state: {
      ...state,
      queue: next.queue,
      entries: next.entries,
      notSent: noteNotSent(state.notSent, next.dropped),
    },
    dropped: next.dropped,
  };
}

/**
 * The queue state after the helper discarded `entry` ("Verwerfen"). Its client id goes into
 * `discarded` (`noteDiscarded`). A discarded undo runs `abandonUndo`, a discarded result entry
 * `abandonEntry`; the undos that rested on it go to the "not sent" list. If the entry is no
 * longer in the queue (another tab sent or discarded it), nothing changes.
 * @param {QueueState} state
 * @param {QueueEntry} entry
 * @returns {{ state: QueueState, dropped: QueueEntry[] }}
 */
export function discardEntry(state, entry) {
  const current = state.queue.find((e) => e.clientId === entry.clientId);
  if (!current) return { state, dropped: [] };
  const next =
    current.command.type === "undo"
      ? abandonUndo(state.entries, state.queue, current)
      : abandonEntry(state.entries, state.queue, current, "discarded");
  return {
    state: {
      ...state,
      queue: next.queue,
      entries: next.entries,
      discarded: noteDiscarded(state.discarded, current),
      notSent: noteNotSent(state.notSent, next.dropped),
    },
    dropped: next.dropped,
  };
}

/**
 * The queue state with a new entry for `command` (`queueEntry`), or null when the page does not
 * take the command: an undo while `canUndo` is false for its match. The Undo button is off then;
 * this check also covers a button that another tab made stale.
 * @param {QueueState} state
 * @param {string} clientId
 * @param {{ type: string, matchId?: string }} command
 * @returns {QueueState | null}
 */
export function addEntry(state, clientId, command) {
  const matchId = command.matchId ?? "";
  if (command.type === "undo" && !canUndo(state.entries, state.queue, matchId)) return null;
  const entry = queueEntry(state.queue, clientId, command, state.discarded);
  return { ...state, queue: [...state.queue, entry] };
}

/**
 * The queue state after "Erneut senden" on an entry the queue gave up on: the entry is sent
 * again, with a fresh count of server errors. If the entry is no longer in the queue (another
 * tab sent or discarded it), nothing changes.
 * @param {QueueState} state
 * @param {string} clientId
 * @returns {QueueState}
 */
export function resendEntry(state, clientId) {
  if (!state.queue.some((e) => e.clientId === clientId)) return state;
  const queue = state.queue.map((e) =>
    e.clientId === clientId ? { ...e, stuck: false, tries: 0 } : e,
  );
  return { ...state, queue };
}

/** The parts of `QueueState`, each stored under its own key. */
export const STATE_KEYS = /** @type {const} */ (["queue", "entries", "discarded", "notSent"]);

/**
 * The parts of the queue state that an action changed. The functions above return an unchanged
 * part as the same object, so a part counts as changed when it is another object.
 * @param {QueueState} before the state as loaded right before the action
 * @param {QueueState} after the state the action returned
 * @returns {("queue" | "entries" | "discarded" | "notSent")[]}
 */
export function changedKeys(before, after) {
  return STATE_KEYS.filter((key) => before[key] !== after[key]);
}

/**
 * Writes the parts of the queue state that an action changed, and only those. Two tabs of one
 * phone share the stored state: a part this tab did not change may hold a fresh record of the
 * other tab, and writing it back would overwrite that record.
 * @param {{ save: (key: "queue" | "entries" | "discarded" | "notSent", value: unknown) => void }} store
 * @param {QueueState} before the state as loaded right before the action
 * @param {QueueState} after the state the action returned
 */
export function saveChanged(store, before, after) {
  for (const key of changedKeys(before, after)) store.save(key, after[key]);
}

/**
 * The "not sent" list after the helper closed it in one tab: only the entries that this tab
 * showed leave. An entry that another tab added meanwhile stays until the helper sees and
 * closes it.
 * @param {NotSentEntry[]} list the list as stored now
 * @param {NotSentEntry[]} shown the entries this tab showed
 * @returns {NotSentEntry[]}
 */
export function closeNotSent(list, shown) {
  const ids = new Set(shown.map((e) => e.clientId));
  return list.filter((e) => !ids.has(e.clientId));
}

/**
 * The connection state the helper page shows. `live` is the state of the live connection
 * (`connectLive`). An open WebSocket does not notice that the browser went offline, so the page
 * shows "offline" when the browser says so (`browserOnline` false) or when the last command got
 * no answer from the network (`lastStatus` 0). A final state of the link wins.
 * @param {string} live "online", "connecting", "offline", "linkRevoked" or "notPublic"
 * @param {boolean} browserOnline `navigator.onLine`
 * @param {number | undefined} lastStatus HTTP status of the last failed try of the queue, 0
 *   without network; undefined after an answer the queue accepted
 * @returns {string}
 */
export function connectionState(live, browserOnline, lastStatus) {
  if (live === "linkRevoked" || live === "notPublic") return live;
  if (!browserOnline || lastStatus === 0) return "offline";
  return live;
}

/**
 * The last failed try of the queue after another tab changed the stored queue: when no entry
 * waits that the queue sends on its own (`nextSendable`), the failed try no longer says anything
 * and the page drops it, as `flush` does when it finds nothing to send. So an idle tab does not
 * keep showing "Offline" after the other tab sent the queue.
 * @template T
 * @param {{ command: { matchId?: string }, stuck?: boolean }[]} queue the queue as stored now
 * @param {T | undefined} lastTry
 * @returns {T | undefined}
 */
export function lastTryAfterChange(queue, lastTry) {
  return nextSendable(queue) < 0 ? undefined : lastTry;
}

/**
 * The message key for the queued count in the header and on a match card: "queued" while the
 * queue waits for the network (no failed try yet, or no network on the last one), "resending"
 * when the server answered the last try with an error that the queue retries, "queuedRepair"
 * when the last answer said that the tournament waits for the organiser's repair
 * (`stateInvalid`), with the same words as the notice.
 * @param {number} count queued entries (`pendingEntries`)
 * @param {number | undefined} lastStatus as in `connectionState`
 * @param {string} [lastCode] `code` of the answer to the last failed try
 * @returns {"queued" | "queuedOne" | "resending" | "resendingOne" | "queuedRepair" | "queuedRepairOne"}
 */
export function queuedKey(count, lastStatus, lastCode) {
  if (lastCode === "stateInvalid") return count === 1 ? "queuedRepairOne" : "queuedRepair";
  const server = lastStatus !== undefined && lastStatus > 0;
  if (server) return count === 1 ? "resendingOne" : "resending";
  return count === 1 ? "queuedOne" : "queued";
}

/**
 * Matches with entries the queue does not send on its own, and where the helper finds them:
 * "stuck" for an entry the queue gave up on or one waiting behind it (the block with "send
 * again" and "discard"), "notSent" for an entry in the "not sent" list. A match with both
 * gets "stuck": it needs the helper's action. The page marks the match card with a link to
 * the list.
 * @param {QueueEntry[]} queue
 * @param {NotSentEntry[]} notSent
 * @returns {Map<string, "stuck" | "notSent">}
 */
export function notSentMarks(queue, notSent) {
  const marks = new Map();
  for (const e of notSent) {
    const matchId = /** @type {{ matchId?: string }} */ (e.command).matchId;
    if (matchId !== undefined) marks.set(matchId, "notSent");
  }
  const pending = new Set(pendingEntries(queue));
  for (const e of queue) {
    if (!pending.has(e) && e.command.matchId !== undefined) marks.set(e.command.matchId, "stuck");
  }
  return marks;
}

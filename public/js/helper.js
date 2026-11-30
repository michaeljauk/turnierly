// The helper page (/h/<token>): result entry on a phone. Goals are deltas, so two helpers never
// lose a goal. Without network, entries go into a queue in localStorage and leave in order when
// the network is back. Every entry carries a client id: the room stores a resend of a stored
// entry once (a refused entry keeps no client id, see docs/api.md). Every entry also carries
// `after`, the client ids of the entries of its match that wait before it: the room does not
// count those as a conflict for an absolute correction or an undo.

import {
  api,
  errorText,
  fill,
  fmt,
  h,
  index,
  matchContext,
  participantName,
  readData,
  showConnection,
  slot,
  t,
  timeOf,
} from "./core.js";
import { planPending } from "./empty-states.js";
import { connectLive } from "./live.js";
import { COMMAND_TIMEOUT_MS } from "./net.js";
import { laterSnapshot, rollsBack, shownPenalties, snapshotGate } from "./optimistic.js";
import {
  addEntry,
  applyAnswer,
  canUndo,
  closeNotSent,
  connectionState,
  discardEntry,
  lastTryAfterChange,
  nextSendable,
  noteNotSent,
  notSentMarks,
  pendingEntries,
  queuedKey,
  requestBody,
  resendEntry,
  retryDelay,
  saveChanged,
  sentCommand,
  sortedEntriesStore,
} from "./policy.js";

const token = location.pathname.split("/")[2];
const commandPath = `/api/v1/helper/${token}/commands`;
const queueKey = `turnierwand-queue-${token.slice(0, 8)}`;
let snapshot = readData("turnierwand-snapshot");
/**
 * Live snapshots that arrive while a command is on its way wait for its answer: the snapshot may
 * already hold the entry that the queue still counts (`snapshotGate` in optimistic.js).
 */
const gate = snapshotGate();
/** Shows `next` if it is at least as new as the snapshot on the page (`laterSnapshot`). */
function showSnapshot(next) {
  snapshot = laterSnapshot(snapshot, next);
}
let sending = false;
let retryTimer = 0;
/** Failed tries in a row, for the backoff. */
let attempts = 0;
const openPenalties = new Set();
let live = null;
/** The last state `connectLive` reported. */
let liveStatus = "connecting";
/** True once any path learned that the link is gone for good (`endLink`). */
let linkEnded = false;
/**
 * Entries that left the queue unsent because the link ended, in the order the page learned of
 * them. The notice names all of them, whichever path reports the end first.
 */
let endedEntries = [];
/**
 * The queue's last failed try: its HTTP status (0 without network or after the deadline) and the
 * `code` of the answer. Undefined after an answer the queue accepted and when nothing waits. The
 * header and the queued count use it (`connectionState`, `queuedKey`).
 * @type {{ status: number, code?: string } | undefined}
 */
let lastTry;
/** Match cards with entries that are not sent (`notSentMarks`), set on each render. */
let cardMarks = new Map();

/** The queue survives a reload. Storage can be missing (private mode): then it lives in memory. */
let memoryQueue = [];
function loadQueue() {
  try {
    const raw = localStorage.getItem(queueKey);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return memoryQueue;
  }
}
function saveQueue(queue) {
  memoryQueue = queue;
  try {
    if (queue.length === 0) localStorage.removeItem(queueKey);
    else localStorage.setItem(queueKey, JSON.stringify(queue));
  } catch {
    // Kept in memory only.
  }
}

const newClientId = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** One line in the notice; an empty text hides it. After the link ended, the notice stays. */
function notice(text) {
  const node = slot("notice");
  if (!node || linkEnded) return;
  node.textContent = text ?? "";
  node.hidden = !text;
}

/** A JSON value in localStorage. Without storage (private mode) it lives in memory. */
function stored(key, empty = () => ({})) {
  let memory = empty();
  return {
    load() {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : empty();
      } catch {
        return memory;
      }
    },
    save(value) {
      memory = value;
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Kept in memory only.
      }
    },
  };
}

/**
 * Versions of this phone's own result entries per match, sorted by version (newest last). An
 * undo names the newest one (`outgoing` in policy.js), so it never takes back an organiser's
 * correction or another phone's entry: the room refuses a helper undo that names no entry of this
 * phone. Every read sorts the lists (`sortedEntriesStore`): an older page stored them in arrival
 * order.
 */
const ownEntries = sortedEntriesStore(stored(`turnierwand-entries-${token.slice(0, 8)}`));
/** Client ids of discarded entries per match: later entries name them in `after`. */
const discardedEntries = stored(`turnierwand-discarded-${token.slice(0, 8)}`);
/**
 * The "not sent" list (`noteNotSent` in policy.js): entries that left the queue unsent because
 * they rested on a discarded or refused entry. It stays until the helper closes it, and every
 * tab of the phone shows it.
 */
const notSentEntries = stored(`turnierwand-not-sent-${token.slice(0, 8)}`, () => []);

/**
 * The queue state of policy.js (`QueueState`), as stored now. Every action loads it right before
 * it runs and saves right after, with no wait in between.
 */
function loadState() {
  return {
    queue: loadQueue(),
    entries: ownEntries.load(),
    discarded: discardedEntries.load(),
    notSent: notSentEntries.load(),
  };
}
const stateParts = {
  queue: { save: saveQueue },
  entries: ownEntries,
  discarded: discardedEntries,
  notSent: notSentEntries,
};
/**
 * Saves only the parts of the state that the action changed (`saveChanged`): a part this tab did
 * not change may hold a fresh record of another tab.
 */
function saveState(before, after) {
  saveChanged({ save: (key, value) => stateParts[key].save(value) }, before, after);
}
// An earlier version kept client ids by version here; nothing reads them any more.
try {
  localStorage.removeItem(`turnierwand-entry-ids-${token.slice(0, 8)}`);
} catch {
  // No storage: nothing to remove.
}

/**
 * Queues a command (`addEntry`). An undo that the page does not allow right now is not queued:
 * the button may be stale after another tab changed the state.
 */
function enqueue(command) {
  const before = loadState();
  const after = addEntry(before, newClientId(), command);
  if (after) saveState(before, after);
  render();
  if (after) void flush();
}

/** "Erneut senden" on an entry the queue gave up on: it goes back into the queue. */
function resend(clientId) {
  const before = loadState();
  saveState(before, resendEntry(before, clientId));
  attempts = 0;
  render();
  void flush();
}

/**
 * "Verwerfen": the entry leaves the queue unsent (`discardEntry` in policy.js). Later entries of
 * its match go on. The room may have stored it despite the server errors: its client id is kept
 * for `after`. After a discarded undo, or a discarded entry that a queued undo rests on, the
 * phone stops undo for the match until it has a new own entry there; undos that cannot be sent
 * safely go to the "not sent" list. If another tab already sent or discarded the entry, nothing
 * changes.
 */
function discard(entry) {
  if (!confirm(fmt(t.helper.discardConfirm, { entry: describe(entry.command) }))) return;
  const before = loadState();
  saveState(before, discardEntry(before, entry).state);
  render();
  void flush();
}

/** One line per queued entry, e.g. "Spiel 3: Tor Heim +1". */
function describe(command) {
  const n =
    (snapshot ? index(snapshot).matches.get(command.matchId)?.number : undefined) ??
    command.matchId;
  switch (command.type) {
    case "startMatch":
      return fmt(t.helper.entryStart, { n });
    case "goal":
      return fmt(t.helper.entryGoal, {
        n,
        side: command.side === "home" ? t.helper.goalHome : t.helper.goalAway,
        delta: command.delta > 0 ? t.helper.plus : t.helper.minus,
      });
    case "setScore":
      return fmt(t.helper.entryScore, { n, ...command.score });
    case "setPenalties":
      return command.penalties
        ? fmt(t.helper.entryPenalties, { n, ...command.penalties })
        : fmt(t.helper.entryPenaltiesCleared, { n });
    case "finishMatch":
      return fmt(t.helper.entryFinish, { n });
    default:
      return fmt(t.helper.entryUndo, { n });
  }
}

/**
 * The queue as the page shows it. After the link ended, no entry waits any more: every entry
 * counts as not sent.
 */
function shownQueue() {
  const queue = loadQueue();
  return linkEnded ? queue.map((e) => ({ ...e, stuck: true })) : queue;
}

/** The link no longer works: the entries that could not leave, by count and one per line. */
function showDropped() {
  const node = slot("notice");
  if (!node) return;
  const entries = endedEntries;
  const head =
    entries.length === 1 ? t.helper.droppedAllOne : fmt(t.helper.droppedAll, { n: entries.length });
  fill(
    node,
    h("p", { text: entries.length === 0 ? t.errors.linkInvalid : head }),
    entries.length > 0
      ? h(
          "ul",
          {},
          entries.map((e) => h("li", { text: describe(e.command) })),
        )
      : null,
  );
  node.hidden = false;
}

/**
 * Names entries that left the queue unsent because the link ended. They also go into the stored
 * "not sent" list, so a reload still names them. Entries named before stay named.
 */
function reportDropped(entries) {
  if (entries.length > 0) {
    const before = loadState();
    saveState(before, { ...before, notSent: noteNotSent(before.notSent, entries) });
    const ids = new Set(entries.map((e) => e.clientId));
    endedEntries = [...endedEntries.filter((e) => !ids.has(e.clientId)), ...entries];
  }
  showDropped();
}

/** Slots with buttons that send something to the room. */
const ACTION_SLOTS = ["matches", "stuck"];

/** Every button that sends something is off, so no tap fails. */
function lockPage() {
  for (const name of ACTION_SLOTS) {
    for (const button of slot(name).querySelectorAll("button")) button.disabled = true;
  }
}

/**
 * The room ended the link for good. Every path that learns it calls this: the socket closing for
 * good, a poll answering 404, and a send answered with `linkRevoked` or `linkInvalid`. Paths
 * can report in any order and more than once: the notice names every entry reported so far. It
 * says what to do, the buttons go off, and the queue sends nothing more.
 * @param {{ command: object }[]} entries entries the queue dropped with the link; entries that
 *   stay in the queue show as not sent in their own list
 */
function endLink(entries) {
  clearTimeout(retryTimer);
  reportDropped(entries);
  linkEnded = true;
  render();
}

/**
 * Sends the queue in order. An entry leaves the queue when the room stored it or refused it for
 * good (see `queueOutcome` in policy.js). Without network, on a server error or while the
 * tournament does not load, the entry stays and the queue tries again with a growing wait. After
 * `MAX_SERVER_TRIES` server errors the queue gives up on the entry: it stays as "not sent" with
 * buttons to send it again or discard it, later entries of its match wait behind it, and entries
 * of other matches go on (see `nextSendable`).
 */
async function flush() {
  if (sending) return;
  sending = true;
  clearTimeout(retryTimer);
  /** True from loading the queue until the answer is stored; false while the page shows it. */
  let inRequest = false;
  /**
   * Live snapshots that came while the request was on its way. Shown after the answer, and also
   * when anything below fails: the live connection counts them as delivered and does not send
   * them again (`since`), so a dropped one would leave the page behind until the next change.
   */
  let held = null;
  try {
    for (;;) {
      if (linkEnded) break;
      inRequest = true;
      const queue = loadQueue();
      const at = nextSendable(queue);
      if (at < 0) {
        // Nothing waits (another tab may have sent it): a failed try no longer says anything.
        lastTry = lastTryAfterChange(queue, lastTry);
        break;
      }
      const entry = queue[at];
      const command = sentCommand(entry, ownEntries.load());
      gate.begin();
      let res;
      held = null;
      try {
        // A request that hangs (network without uplink) counts as no network after the deadline.
        res = await api(commandPath, requestBody(entry, command), undefined, {
          timeoutMs: COMMAND_TIMEOUT_MS,
        });
      } finally {
        held = gate.end();
      }
      const code = res.body?.code;
      // The state as stored now: another tab may have changed it during the request.
      const before = loadState();
      const result = applyAnswer(before, entry, command, res.status, res.body);
      saveState(before, result.state);
      // The try's outcome is recorded below before anything renders: an error from here on is
      // not a try without network.
      inRequest = false;
      // After the answer is stored: the entry left the queue if the room stored or refused it.
      showSnapshot(held);
      held = null;
      if (result.outcome === "retry") {
        lastTry = { status: res.status, code };
        showLink();
        // Without network the banner and the header say so; a server answer gets a notice.
        if (res.status !== 0) {
          notice(code === "stateInvalid" ? t.helper.waitingRepair : t.helper.retrying);
        }
        if (result.stuck) {
          attempts = 0;
          notice("");
          render();
          continue;
        }
        retryTimer = setTimeout(flush, retryDelay(attempts));
        attempts += 1;
        break;
      }
      attempts = 0;
      lastTry = undefined;
      showLink();
      if (result.outcome === "linkGone") {
        endLink(result.gone);
        break;
      }
      if (result.outcome === "sent") {
        showSnapshot(res.body?.snapshot);
        notice("");
      } else if (linkEnded) {
        // The notice no longer shows single answers: the entry joins the ones the link ended on.
        reportDropped([entry]);
      } else {
        // A refused goal or penalty entry left the shown score: say that it is back.
        const refused = fmt(t.helper.dropped, {
          entry: describe(command),
          message: errorText(res.body),
        });
        notice(rollsBack(command) ? `${refused} ${t.helper.rolledBack}` : refused);
      }
      render();
    }
  } catch {
    // A live snapshot kept for this request is shown anyway: at worst the entry counts twice
    // until the resend's answer, as after a lost answer.
    showSnapshot(held);
    // An unexpected error must not stop the queue: the queue tries again later. Only an error on
    // the request path (a browser API the request relies on is missing, storage fails) counts as
    // a try without network. An error while the page shows a stored answer (render, notice)
    // keeps the try status recorded for that answer.
    if (inRequest) lastTry = { status: 0, code: "network" };
    // Also an error while the page shows a stored answer waits `retryDelay` before the next
    // entry, so the rest of the queue pauses although the network did not fail. Such an error is
    // a bug of the page, and the pause only delays the queue; nothing is lost.
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flush, retryDelay(attempts));
    attempts += 1;
    showLink();
  } finally {
    sending = false;
    render();
  }
}

/**
 * Score with the goals that the queue still sends on its own (`pendingEntries`): a goal the
 * queue gave up on, or one behind it, is not counted.
 */
function shownScore(match) {
  const score = { ...(match.score ?? { home: 0, away: 0 }) };
  for (const { command } of pendingEntries(shownQueue())) {
    if (command.type === "goal" && command.matchId === match.id) {
      score[command.side] = Math.max(0, score[command.side] + command.delta);
    }
  }
  return score;
}

/** Queued entries of a match, by the same rule as the header count (`pendingEntries`). */
const pendingFor = (matchId) =>
  pendingEntries(shownQueue()).filter((e) => e.command.matchId === matchId).length;

function bigButton(label, onClick, options = {}) {
  return h("button", {
    type: "button",
    class: `big ${options.class ?? ""}`,
    text: label,
    disabled: options.disabled,
    "aria-label": options.label,
    onClick,
  });
}

/** Undo takes back only an entry of this phone: without one the button is off. */
const undoable = (match) => canUndo(ownEntries.load(), loadQueue(), match.id);

function undoButton(match) {
  return bigButton(
    t.helper.undo,
    () => {
      if (confirm(fmt(t.helper.undoConfirm, { n: match.number }))) {
        enqueue({ type: "undo", matchId: match.id });
      }
    },
    { class: "secondary", disabled: !undoable(match) },
  );
}

function undoHint(match) {
  return undoable(match) || linkEnded
    ? null
    : h("p", { class: "muted", text: t.helper.undoOwnOnly });
}

function goalRow(match, side) {
  const label = side === "home" ? t.helper.goalHome : t.helper.goalAway;
  const team = participantName(snapshot, match[side]);
  return h(
    "div",
    { class: "goal-row" },
    h("span", { class: "goal-label" }, h("strong", { text: label }), h("span", { text: team })),
    bigButton(t.helper.minus, () => enqueue({ type: "goal", matchId: match.id, side, delta: -1 }), {
      class: "minus",
      label: `${label} ${t.helper.minus}`,
    }),
    bigButton(t.helper.plus, () => enqueue({ type: "goal", matchId: match.id, side, delta: 1 }), {
      class: "plus",
      label: `${label} ${t.helper.plus}`,
    }),
  );
}

function penaltiesForm(match) {
  const current = match.penalties ?? { home: 0, away: 0 };
  const input = (name, label, value) =>
    h(
      "label",
      {},
      label,
      h("input", {
        name,
        type: "number",
        min: 0,
        max: 99,
        inputmode: "numeric",
        value,
        required: true,
      }),
    );
  const form = h(
    "form",
    { class: "penalties-form" },
    input("home", t.helper.penaltiesHome, current.home),
    input("away", t.helper.penaltiesAway, current.away),
    h("button", { type: "submit", class: "big", text: t.helper.savePenalties }),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    openPenalties.delete(match.id);
    enqueue({
      type: "setPenalties",
      matchId: match.id,
      penalties: { home: Number(data.get("home")), away: Number(data.get("away")) },
      expectedVersion: snapshot.version,
    });
  });
  return form;
}

/** The queued count, worded by why the queue waits (`queuedKey`). */
const queuedText = (n) => fmt(t.helper[queuedKey(n, lastTry?.status, lastTry?.code)], { n });

/**
 * Where the helper finds the entries of a match that are not sent: the block with "send again"
 * and "discard", the notice that names the entries the link ended on, or the "not sent" list.
 */
function notSentTarget(match, mark) {
  if (mark === "stuck") return "#stuck";
  return endedEntries.some((e) => e.command.matchId === match.id) ? "#notice" : "#not-sent";
}

/** A note on a match card whose entries are not sent, with a link to where they are listed. */
function notSentNote(match) {
  const mark = cardMarks.get(match.id);
  if (!mark) return null;
  return h("a", {
    class: "tag not-sent-tag",
    href: notSentTarget(match, mark),
    text: t.helper.cardNotSent,
  });
}

function matchHead(match) {
  const pending = pendingFor(match.id);
  return h(
    "div",
    { class: "card-head" },
    h("strong", { text: fmt(t.common.matchNumber, { n: match.number }) }),
    h("span", {
      text: `${timeOf(match.scheduledAt)} · ${fmt(t.common.field, { n: match.field })}`,
    }),
    h("span", { text: matchContext(snapshot, match) }),
    pending > 0 ? h("span", { class: "tag", text: queuedText(pending) }) : null,
    notSentNote(match),
  );
}

function liveCard(match) {
  const score = shownScore(match);
  // Penalties waiting in the queue show at once, as goals do.
  const penalties = shownPenalties(match, pendingEntries(loadQueue()));
  const level = score.home === score.away;
  const blocked = match.needsPenalties && pendingFor(match.id) === 0;
  return h(
    "article",
    { class: "helper-card live", "data-match": match.id },
    matchHead(match),
    h(
      "p",
      { class: "big-score", "aria-live": "polite" },
      h("span", { text: participantName(snapshot, match.home) }),
      h("strong", { text: `${score.home}:${score.away}` }),
      h("span", { text: participantName(snapshot, match.away) }),
    ),
    penalties ? h("p", { class: "muted", text: fmt(t.plan.afterPenalties, penalties) }) : null,
    goalRow(match, "home"),
    goalRow(match, "away"),
    level
      ? bigButton(
          t.helper.penalties,
          () => {
            if (openPenalties.has(match.id)) openPenalties.delete(match.id);
            else openPenalties.add(match.id);
            render();
          },
          { class: "secondary" },
        )
      : null,
    level && openPenalties.has(match.id) ? penaltiesForm(match) : null,
    blocked ? h("p", { class: "warn", text: t.helper.finishBlocked }) : null,
    h(
      "div",
      { class: "card-actions" },
      bigButton(
        t.helper.finish,
        () => {
          if (
            confirm(
              fmt(t.helper.finishConfirm, {
                n: match.number,
                score: `${score.home}:${score.away}`,
              }),
            )
          ) {
            enqueue({ type: "finishMatch", matchId: match.id });
          }
        },
        { class: "primary", disabled: blocked },
      ),
      undoButton(match),
    ),
    undoHint(match),
  );
}

function scheduledCard(match) {
  const ready = match.home.kind === "team" && match.away.kind === "team";
  const pendingStart = loadQueue().some(
    (e) => e.command.type === "startMatch" && e.command.matchId === match.id,
  );
  return h(
    "article",
    { class: "helper-card", "data-match": match.id },
    matchHead(match),
    h(
      "p",
      { class: "teams" },
      h("span", { text: participantName(snapshot, match.home) }),
      h("span", { class: "vs", text: "-" }),
      h("span", { text: participantName(snapshot, match.away) }),
    ),
    bigButton(t.helper.start, () => enqueue({ type: "startMatch", matchId: match.id }), {
      class: "primary",
      disabled: !ready || pendingStart,
    }),
  );
}

function doneCard(match) {
  return h(
    "article",
    { class: "helper-card done", "data-match": match.id },
    matchHead(match),
    h(
      "p",
      { class: "teams" },
      h("span", { text: participantName(snapshot, match.home) }),
      h("strong", { text: match.score ? `${match.score.home}:${match.score.away}` : "" }),
      h("span", { text: participantName(snapshot, match.away) }),
    ),
    undoButton(match),
    undoHint(match),
  );
}

/**
 * Entries the queue gave up on, each with "send again" and "discard", and the entries of their
 * matches that wait behind them. The queued count leaves both out (`pendingEntries`).
 */
function renderStuck(entries) {
  const node = slot("stuck");
  if (!node) return;
  node.hidden = entries.length === 0;
  fill(
    node,
    entries.length > 0 && !linkEnded ? h("p", { text: t.helper.notSentHint }) : null,
    entries.length > 0
      ? h(
          "ul",
          {},
          entries.map((entry) =>
            h(
              "li",
              {},
              h("span", {
                text: fmt(entry.stuck ? t.helper.notSent : t.helper.waitsBehind, {
                  entry: describe(entry.command),
                }),
              }),
              entry.stuck
                ? h(
                    "span",
                    { class: "stuck-actions" },
                    h("button", {
                      type: "button",
                      class: "button ghost small",
                      text: t.helper.resend,
                      onClick: () => resend(entry.clientId),
                    }),
                    h("button", {
                      type: "button",
                      class: "button ghost small",
                      text: t.helper.discard,
                      onClick: () => discard(entry),
                    }),
                  )
                : null,
            ),
          ),
        )
      : null,
  );
}

/**
 * The "not sent" list (`notSentEntries`): one line per entry and a button that closes the list.
 * It stays until the helper closes it, also across new entries and notices.
 */
function renderNotSent() {
  const node = slot("not-sent");
  if (!node) return;
  // The notice already names the entries the link ended on.
  const named = new Set(endedEntries.map((e) => e.clientId));
  const list = notSentEntries.load().filter((e) => !named.has(e.clientId));
  node.hidden = list.length === 0;
  fill(
    node,
    list.length > 0
      ? h(
          "div",
          { class: "not-sent-head" },
          h("p", { text: t.helper.notSentListHint }),
          h("button", {
            type: "button",
            class: "button ghost small",
            text: t.helper.closeList,
            onClick: () => {
              // Only the entries this tab showed: another tab may have added one meanwhile.
              notSentEntries.save(closeNotSent(notSentEntries.load(), list));
              render();
            },
          }),
        )
      : null,
    list.length > 0
      ? h(
          "ul",
          {},
          list.map((e) => h("li", { text: fmt(t.helper.notSent, { entry: describe(e.command) }) })),
        )
      : null,
  );
}

function fieldFilter() {
  return new URLSearchParams(location.search).get("field") ?? "";
}

/**
 * The connection state in the header and the offline banner (`connectionState`): an open socket
 * does not show "Live" while the browser is offline or the last command got no answer.
 */
function showLink() {
  const open = live?.connected ? "online" : liveStatus === "online" ? "connecting" : liveStatus;
  const base = linkEnded ? "linkRevoked" : open;
  const state = connectionState(base, navigator.onLine, lastTry?.status);
  // The banner says that entries wait for the network: not when only the live socket is down.
  const noNetwork = !navigator.onLine || lastTry?.status === 0;
  slot("offline").hidden = !noNetwork || state !== "offline";
  if (snapshot) showConnection(state, snapshot);
}

function render() {
  if (!snapshot) return;
  const name = slot("name");
  if (name) name.textContent = snapshot.tournament.name;
  showLink();
  const select = slot("field-filter");
  const fields = [...new Set(snapshot.matches.map((m) => m.field))].sort((a, b) => a - b);
  const current = fieldFilter();
  if (select.options.length !== fields.length + 1) {
    select.replaceChildren(
      select.options[0],
      ...fields.map((f) => h("option", { value: String(f), text: fmt(t.common.field, { n: f }) })),
    );
  }
  select.value = current;
  const inField = (m) => !current || String(m.field) === current;
  const matches = index(snapshot).matches;
  const running = snapshot.live
    .map((id) => matches.get(id))
    .filter(Boolean)
    .filter(inField);
  const next = snapshot.matches
    .filter((m) => m.status === "scheduled")
    .filter(inField)
    .slice(0, 4);
  const done = snapshot.recent
    .map((id) => matches.get(id))
    .filter(Boolean)
    .filter(inField)
    .slice(0, 2);
  const queue = shownQueue();
  const waiting = pendingEntries(queue);
  cardMarks = notSentMarks(queue, notSentEntries.load());
  const queued = slot("queue");
  queued.hidden = waiting.length === 0;
  queued.textContent = queuedText(waiting.length);
  renderStuck(queue.filter((e) => !waiting.includes(e)));
  renderNotSent();
  const sections = [];
  if (running.length) sections.push(h("h2", { text: t.helper.running }), running.map(liveCard));
  if (next.length) sections.push(h("h2", { text: t.helper.upcoming }), next.map(scheduledCard));
  if (done.length) sections.push(h("h2", { text: t.helper.done }), done.map(doneCard));
  if (sections.length === 0) {
    const none = planPending(snapshot) ? t.plan.planPending : t.helper.noMatches;
    sections.push(h("p", { class: "muted", text: none }));
  }
  // Keep the focus on the button that was pressed across the re-render.
  const active = document.activeElement;
  const focusKey =
    active?.closest?.("[data-match]") && active.tagName === "BUTTON"
      ? [
          active.closest("[data-match]").dataset.match,
          active.textContent,
          active.getAttribute("aria-label"),
        ]
      : null;
  fill(slot("matches"), sections);
  if (focusKey) {
    const card = slot("matches").querySelector(`[data-match="${focusKey[0]}"]`);
    const again = [...(card?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent === focusKey[1] && b.getAttribute("aria-label") === focusKey[2],
    );
    again?.focus();
  }
  slot("intro").hidden = linkEnded;
  if (linkEnded) lockPage();
}

slot("field-filter").addEventListener("change", (event) => {
  const params = new URLSearchParams(location.search);
  if (event.target.value) params.set("field", event.target.value);
  else params.delete("field");
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
  render();
});
window.addEventListener("online", () => {
  render();
  void flush();
});
window.addEventListener("offline", () => render());
// Another tab of this phone changed the queue, the own entries or the "not sent" list: show the
// stored state, so a button of this tab does not act on an entry that is gone. When the other tab
// sent what waited, this tab's failed try no longer says anything (`lastTryAfterChange`): an idle
// tab does not keep showing "Offline".
window.addEventListener("storage", () => {
  lastTry = lastTryAfterChange(loadQueue(), lastTry);
  render();
});

live = connectLive({
  wsPath: `/api/v1/helper/${token}/ws`,
  pollPath: `/api/v1/helper/${token}/state`,
  goneState: "linkRevoked",
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    const shown = gate.offer(next);
    if (!shown) return;
    // Only a snapshot at least as new as the one shown: the command answer may have come first.
    showSnapshot(shown);
    render();
  },
  onStatus: (state) => {
    liveStatus = state;
    showLink();
    if (state === "online") void flush();
    if (state === "linkRevoked") endLink([]);
  },
});
render();
void flush();

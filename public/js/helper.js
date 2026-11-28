// The helper page (/h/<token>): result entry on a phone. Goals are deltas, so two helpers never
// lose a goal. Without network, entries go into a queue in localStorage and leave in order when
// the network is back. Every entry carries a client id: the room runs a resend once. Every entry
// also carries `after`, the client ids of the entries of its match that wait before it: the room
// does not count those as a conflict for an absolute correction or an undo.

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
import { connectLive } from "./live.js";
import {
  abandonUndo,
  canUndo,
  countsAsServerError,
  MAX_SERVER_TRIES,
  nextSendable,
  noteDiscarded,
  outgoing,
  pendingEntries,
  queueEntry,
  queueOutcome,
  recordAnswer,
  requestBody,
  retryDelay,
} from "./policy.js";

const token = location.pathname.split("/")[2];
const commandPath = `/api/v1/helper/${token}/commands`;
const queueKey = `turnierly-queue-${token.slice(0, 8)}`;
let snapshot = readData("turnierly-snapshot");
let sending = false;
let retryTimer = 0;
/** Failed tries in a row, for the backoff. */
let attempts = 0;
const openPenalties = new Set();
let live = null;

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

/** True while the notice lists entries that left the queue unsent (`noticeLines`). */
let keepNotice = false;

/** One line in the notice; an empty text hides it, unless it lists entries that were not sent. */
function notice(text) {
  const node = slot("notice");
  if (!node) return;
  if (!text && keepNotice) return;
  keepNotice = false;
  node.textContent = text ?? "";
  node.hidden = !text;
}

/**
 * Several lines in the notice, e.g. the undos that left the queue unsent. They stay until the
 * helper's next entry, so a later sent entry does not hide them at once.
 */
function noticeLines(lines) {
  const node = slot("notice");
  if (!node || lines.length === 0) return;
  fill(
    node,
    lines.map((text) => h("p", { text })),
  );
  node.hidden = false;
  keepNotice = true;
}

/** One "<entry>: not sent" line per entry (`t.helper.notSent`). */
const notSentLines = (entries) =>
  entries.map((e) => fmt(t.helper.notSent, { entry: describe(e.command) }));

/** A JSON value in localStorage. Without storage (private mode) it lives in memory. */
function stored(key) {
  let memory = {};
  return {
    load() {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : {};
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
 * Versions of this phone's own result entries per match, newest last. An undo names the newest
 * one (`outgoing` in policy.js), so it never takes back an organiser's correction or another
 * phone's entry: the room refuses a helper undo that names no entry of this phone.
 */
const ownEntries = stored(`turnierly-entries-${token.slice(0, 8)}`);
/** Client ids of discarded entries per match: later entries name them in `after`. */
const discardedEntries = stored(`turnierly-discarded-${token.slice(0, 8)}`);
// An earlier version kept client ids by version here; nothing reads them any more.
try {
  localStorage.removeItem(`turnierly-entry-ids-${token.slice(0, 8)}`);
} catch {
  // No storage: nothing to remove.
}

/**
 * An undo that the helper discarded or that the room refused for good: the phone forgets its
 * own entries of the match and drops the queued undos that rested on them (`abandonUndo`).
 * Returns the dropped entries.
 */
function abandon(entry) {
  const next = abandonUndo(ownEntries.load(), loadQueue(), entry);
  ownEntries.save(next.entries);
  saveQueue(next.queue);
  return next.dropped;
}

function enqueue(command) {
  if (keepNotice) {
    keepNotice = false;
    notice("");
  }
  const queue = loadQueue();
  saveQueue([...queue, queueEntry(queue, newClientId(), command, discardedEntries.load())]);
  render();
  void flush();
}

/** Changes the fields of one queued entry, if it is still in the queue. */
function updateEntry(clientId, fields) {
  saveQueue(loadQueue().map((e) => (e.clientId === clientId ? { ...e, ...fields } : e)));
}

/** "Erneut senden" on an entry the queue gave up on: it goes back into the queue. */
function resend(clientId) {
  updateEntry(clientId, { stuck: false, tries: 0 });
  attempts = 0;
  render();
  void flush();
}

/**
 * "Verwerfen": the entry leaves the queue unsent. Later entries of its match go on. The room may
 * have stored it despite the server errors: its client id is kept for `after`
 * (`noteDiscarded`). After a discarded undo the phone cannot know which own entries of the match
 * are still in force, so it stops undo for the match until it has a new own entry there
 * (`abandon`); the undos queued behind it that rested on those entries are not sent either.
 */
function discard(entry) {
  if (!confirm(fmt(t.helper.discardConfirm, { entry: describe(entry.command) }))) return;
  discardedEntries.save(noteDiscarded(discardedEntries.load(), entry));
  if (entry.command.type === "undo") {
    const dropped = abandon(entry);
    keepNotice = false;
    notice("");
    noticeLines(notSentLines(dropped));
  } else {
    saveQueue(loadQueue().filter((e) => e.clientId !== entry.clientId));
  }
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

/** The link no longer works: the entries that could not leave, by count and one per line. */
function showDropped(entries) {
  const node = slot("notice");
  if (!node) return;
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
  try {
    for (;;) {
      const queue = loadQueue();
      const at = nextSendable(queue);
      if (at < 0) break;
      const entry = queue[at];
      const command = outgoing(entry.command, ownEntries.load());
      const res = await api(commandPath, requestBody(entry, command));
      const code = res.body?.code;
      const outcome = queueOutcome(res.status, code);
      if (outcome === "retry") {
        const offline = res.status === 0;
        slot("offline").hidden = !offline;
        if (offline) showConnection("offline", snapshot);
        else if (code === "stateInvalid") notice(t.helper.waitingRepair);
        else notice(fmt(t.helper.retrying, { message: errorText(res.body) }));
        if (countsAsServerError(res.status, code)) {
          const tries = (entry.tries ?? 0) + 1;
          if (tries >= MAX_SERVER_TRIES) {
            updateEntry(entry.clientId, { tries, stuck: true });
            attempts = 0;
            notice("");
            render();
            continue;
          }
          updateEntry(entry.clientId, { tries });
        }
        retryTimer = setTimeout(flush, retryDelay(attempts));
        attempts += 1;
        break;
      }
      attempts = 0;
      slot("offline").hidden = true;
      if (outcome === "linkGone") {
        showDropped(loadQueue());
        saveQueue([]);
        break;
      }
      if (outcome === "sent" && res.body?.snapshot) {
        saveQueue(loadQueue().filter((e) => e.clientId !== entry.clientId));
        // A resend of a stored entry answers the version the entry got.
        ownEntries.save(recordAnswer(ownEntries.load(), command, res.body));
        if (res.body.snapshot.version >= (snapshot?.version ?? -1)) snapshot = res.body.snapshot;
        notice("");
      } else if (outcome === "refused" && command.type === "undo") {
        // The phone's idea of its newest entry was wrong: stop undo for the match.
        const dropped = abandon(entry);
        noticeLines([
          fmt(t.helper.dropped, { entry: describe(command), message: errorText(res.body) }),
          ...notSentLines(dropped),
        ]);
      } else {
        saveQueue(loadQueue().filter((e) => e.clientId !== entry.clientId));
        notice(fmt(t.helper.dropped, { entry: describe(command), message: errorText(res.body) }));
      }
      render();
    }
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
  for (const { command } of pendingEntries(loadQueue())) {
    if (command.type === "goal" && command.matchId === match.id) {
      score[command.side] = Math.max(0, score[command.side] + command.delta);
    }
  }
  return score;
}

/** Queued entries of a match, by the same rule as the header count (`pendingEntries`). */
const pendingFor = (matchId) =>
  pendingEntries(loadQueue()).filter((e) => e.command.matchId === matchId).length;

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
  return undoable(match) ? null : h("p", { class: "muted", text: t.helper.undoOwnOnly });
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
    pending > 0
      ? h("span", {
          class: "tag",
          text: pending === 1 ? t.helper.queuedOne : fmt(t.helper.queued, { n: pending }),
        })
      : null,
  );
}

function liveCard(match) {
  const score = shownScore(match);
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
    match.penalties
      ? h("p", { class: "muted", text: fmt(t.plan.afterPenalties, match.penalties) })
      : null,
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
    entries.length > 0 ? h("p", { text: t.helper.notSentHint }) : null,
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

function fieldFilter() {
  return new URLSearchParams(location.search).get("field") ?? "";
}

function render() {
  if (!snapshot) return;
  const name = slot("name");
  if (name) name.textContent = snapshot.tournament.name;
  showConnection(
    live?.connected ? "online" : navigator.onLine ? "connecting" : "offline",
    snapshot,
  );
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
  const queue = loadQueue();
  const waiting = pendingEntries(queue);
  const queued = slot("queue");
  queued.hidden = waiting.length === 0;
  queued.textContent =
    waiting.length === 1 ? t.helper.queuedOne : fmt(t.helper.queued, { n: waiting.length });
  renderStuck(queue.filter((e) => !waiting.includes(e)));
  const sections = [];
  if (running.length) sections.push(h("h2", { text: t.helper.running }), running.map(liveCard));
  if (next.length) sections.push(h("h2", { text: t.helper.upcoming }), next.map(scheduledCard));
  if (done.length) sections.push(h("h2", { text: t.helper.done }), done.map(doneCard));
  if (sections.length === 0) sections.push(h("p", { class: "muted", text: t.helper.noMatches }));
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
}

slot("field-filter").addEventListener("change", (event) => {
  const params = new URLSearchParams(location.search);
  if (event.target.value) params.set("field", event.target.value);
  else params.delete("field");
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
  render();
});
window.addEventListener("online", () => void flush());

live = connectLive({
  wsPath: `/api/v1/helper/${token}/ws`,
  pollPath: `/api/v1/helper/${token}/state`,
  goneState: "linkRevoked",
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    render();
  },
  onStatus: (state) => {
    if (snapshot) showConnection(state, snapshot);
    if (state === "online") void flush();
    // The room closed the socket for good: list what still waits, the next send says why.
    if (state === "linkRevoked") {
      if (loadQueue().length > 0) void flush();
      else showDropped([]);
    }
  },
});
render();
void flush();

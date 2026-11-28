// The helper page (/h/<token>): result entry on a phone. Goals are deltas, so two helpers never
// lose a goal. Without network, entries go into a queue in localStorage and leave in order when
// the network is back. Every entry carries a client id: the room runs a resend once.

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

const token = location.pathname.split("/")[2];
const commandPath = `/api/v1/helper/${token}/commands`;
const queueKey = `turnierly-queue-${token.slice(0, 8)}`;
let snapshot = readData("turnierly-snapshot");
let sending = false;
let retryTimer = 0;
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

function notice(text) {
  const node = slot("notice");
  if (!node) return;
  node.textContent = text ?? "";
  node.hidden = !text;
}

/**
 * Versions of this link's own result entries per match, newest last. An undo names the newest
 * one, so it never takes back an organiser's correction or another helper's entry: the room
 * refuses the undo when a later entry changed the match.
 */
const entriesKey = `turnierly-entries-${token.slice(0, 8)}`;
let memoryEntries = {};
function loadEntries() {
  try {
    const raw = localStorage.getItem(entriesKey);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return memoryEntries;
  }
}
function saveEntries(entries) {
  memoryEntries = entries;
  try {
    localStorage.setItem(entriesKey, JSON.stringify(entries));
  } catch {
    // Kept in memory only.
  }
}
function rememberEntry(matchId, version) {
  const entries = loadEntries();
  entries[matchId] = [...(entries[matchId] ?? []), version].slice(-50);
  saveEntries(entries);
}
function forgetEntry(matchId) {
  const entries = loadEntries();
  entries[matchId] = (entries[matchId] ?? []).slice(0, -1);
  saveEntries(entries);
}
/** The command as it leaves: an undo gets the version of this link's newest entry. */
function outgoing(command) {
  if (command.type !== "undo" || command.entryVersion !== undefined) return command;
  const own = loadEntries()[command.matchId] ?? [];
  const last = own[own.length - 1];
  return last === undefined ? command : { ...command, entryVersion: last };
}

function enqueue(command) {
  saveQueue([...loadQueue(), { clientId: newClientId(), command }]);
  render();
  void flush();
}

/** Sends the queue in order. Stops at a network failure and tries again later. */
async function flush() {
  if (sending) return;
  sending = true;
  clearTimeout(retryTimer);
  try {
    for (;;) {
      const queue = loadQueue();
      const entry = queue[0];
      if (!entry) break;
      const command = outgoing(entry.command);
      const res = await api(commandPath, { ...command, clientId: entry.clientId });
      if (res.status === 0 || res.status >= 500) {
        slot("offline").hidden = false;
        showConnection("offline", snapshot);
        retryTimer = setTimeout(flush, 4000);
        break;
      }
      slot("offline").hidden = true;
      saveQueue(loadQueue().filter((e) => e.clientId !== entry.clientId));
      if (res.status === 200 && res.body?.snapshot) {
        if (res.body.changed && !res.body.data?.duplicate) {
          if (command.type === "undo") forgetEntry(command.matchId);
          else rememberEntry(command.matchId, res.body.version);
        }
        if (res.body.snapshot.version >= (snapshot?.version ?? -1)) snapshot = res.body.snapshot;
        notice("");
      } else if (res.status === 404 && res.body?.code === "linkInvalid") {
        notice(t.errors.linkInvalid);
        saveQueue([]);
        break;
      } else {
        notice(fmt(t.helper.dropped, { message: errorText(res.body) }));
      }
      render();
    }
  } finally {
    sending = false;
    render();
  }
}

/** Score with the goals that still wait in the queue. */
function shownScore(match) {
  const score = { ...(match.score ?? { home: 0, away: 0 }) };
  for (const { command } of loadQueue()) {
    if (command.type === "goal" && command.matchId === match.id) {
      score[command.side] = Math.max(0, score[command.side] + command.delta);
    }
  }
  return score;
}

const pendingFor = (matchId) => loadQueue().filter((e) => e.command.matchId === matchId).length;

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
      bigButton(
        t.helper.undo,
        () => {
          if (confirm(fmt(t.helper.undoConfirm, { n: match.number }))) {
            enqueue({ type: "undo", matchId: match.id });
          }
        },
        { class: "secondary" },
      ),
    ),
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
    bigButton(
      t.helper.undo,
      () => {
        if (confirm(fmt(t.helper.undoConfirm, { n: match.number }))) {
          enqueue({ type: "undo", matchId: match.id });
        }
      },
      { class: "secondary" },
    ),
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
  const queued = slot("queue");
  queued.hidden = queue.length === 0;
  queued.textContent =
    queue.length === 1 ? t.helper.queuedOne : fmt(t.helper.queued, { n: queue.length });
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
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    render();
  },
  onStatus: (state) => {
    if (snapshot) showConnection(state, snapshot);
    if (state === "online") void flush();
  },
});
render();
void flush();

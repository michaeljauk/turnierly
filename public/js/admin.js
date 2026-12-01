// The organiser wizard for one tournament. It renders from the admin snapshot (docs/api.md) and
// writes through the command API. Every organiser command carries the version the organiser
// saw; on a conflict the view reloads and says so.

import {
  api,
  formText,
  dateText,
  errorText,
  fill,
  fmt,
  h,
  matchContext,
  participantName,
  readData,
  scoreText,
  showConnection,
  slot,
  t,
  teamName,
  timeOf,
  wireLogout,
  withLang,
} from "./core.js";
import { issueLines } from "./error-text.js";
import { connectLive } from "./live.js";
import { addTeams, nameTaken, teamLabel } from "./team-list.js";
import { toast } from "./toast.js";
import { qrCode } from "./views.js";

const page = readData("turnierwand-page");
let snap = readData("turnierwand-snapshot");
const base = `/api/v1/admin/tournaments/${page.slug}`;
const STEPS = [
  "settings",
  "teams",
  "groups",
  "schedule",
  "finals",
  "helpers",
  "results",
  "decisions",
  "publish",
  "audit",
];
/** Steps with forms the organiser types into. A live update does not redraw them. */
const FORM_STEPS = new Set(["settings", "teams", "groups", "finals"]);
const CRITERIA = [
  "points",
  "goalDifference",
  "goalsFor",
  "headToHead",
  "penalties",
  "shootout",
  "lots",
];
const LETTERS = "ABCDEFGHIJKLMNOP";

let step = stepFromUrl();
/** Unsaved edits of the current step. Reset when the step changes or a save succeeds. */
let draft = {};
/** The token of a helper link just created. Shown once. */
let freshLink = null;
let audit = { entries: [], done: false };

function stepFromUrl() {
  const value = new URLSearchParams(location.search).get("step");
  return STEPS.includes(value) ? value : "settings";
}

// ---------------------------------------------------------------------------------------------
// Commands and state

function notice(text, kind = "error") {
  const node = slot("notice");
  if (!text) {
    node.hidden = true;
    node.replaceChildren();
    return;
  }
  node.hidden = false;
  node.dataset.kind = kind;
  node.textContent = text;
}

async function reload() {
  const res = await api(`${base}/state`);
  if (res.status === 200) snap = res.body;
  else if (res.status === 401)
    location.href = withLang(
      `/login?next=${encodeURIComponent(location.pathname + location.search)}`,
    );
}

/**
 * Runs one command with the current version. Answers the command answer, or null after it showed
 * the problem in plain words. `options.quiet` skips the "saved" notice; `options.reload: false`
 * keeps the view (the caller already shows the change) and takes only the new version.
 */
async function send(command, options = {}) {
  const res = await api(`${base}/commands`, { ...command, expectedVersion: snap.version });
  if (res.status === 200) {
    if (options.reload === false) snap = { ...snap, version: res.body.version };
    else await reload();
    if (!options.quiet) notice(t.common.saved, "ok");
    return res.body;
  }
  if (res.status === 409 && res.body?.code === "versionConflict") {
    await reload();
    draft = {};
    render();
    notice(t.errors.versionConflict);
    return null;
  }
  notice(errorText(res.body, subjectLabel));
  return null;
}

/** Readable name of an issue subject: a team, a group or a match. Null for anything else. */
function subjectLabel(subject) {
  const state = snap.state;
  const team = state.teams.find((x) => x.id === subject);
  if (team) return team.name;
  const group = state.groups.find((g) => g.id === subject);
  if (group) return group.name;
  const match = state.matches.find((m) => m.id === subject);
  return match ? fmt(t.common.matchNumber, { n: match.number }) : null;
}

// ---------------------------------------------------------------------------------------------
// Small building blocks

const input = (attrs) => h("input", attrs);

function field(label, control, hint) {
  return h(
    "label",
    { class: "field" },
    h("span", { class: "label", text: label }),
    control,
    hint ?? null,
  );
}

function issueList(issues) {
  const items = issues.flatMap((i) =>
    issueLines([i], t, subjectLabel).map((line) =>
      h(
        "li",
        { class: i.severity },
        h("strong", { text: i.severity === "error" ? t.issues.error : t.issues.warning }),
        ` ${line}`,
      ),
    ),
  );
  return items.length === 0 ? null : h("ul", { class: "issues" }, items);
}

const issuesFor = (pred) => (snap.issues ?? []).filter(pred);

function button(label, onClick, cls = "button", attrs = {}) {
  return h("button", { type: "button", class: cls, text: label, onClick, ...attrs });
}

/** Up and down buttons for a list item. */
function moveButtons(list, i, rerender, name) {
  const move = (delta) => {
    const j = i + delta;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    rerender();
    // Keep the keyboard on the moved item.
    document.querySelector(`[data-move="${name}-${j}-${delta < 0 ? "up" : "down"}"]`)?.focus();
  };
  return [
    h("button", {
      type: "button",
      class: "icon-button",
      "aria-label": `${t.common.up}: ${name}`,
      title: t.common.up,
      "data-move": `${name}-${i}-up`,
      disabled: i === 0,
      text: "↑",
      onClick: () => move(-1),
    }),
    h("button", {
      type: "button",
      class: "icon-button",
      "aria-label": `${t.common.down}: ${name}`,
      title: t.common.down,
      "data-move": `${name}-${i}-down`,
      disabled: i === list.length - 1,
      text: "↓",
      onClick: () => move(1),
    }),
  ];
}

/**
 * Drag data types of this page. The type names the list (browsers show only the types, not the
 * data, during dragover), so an item of another list, dragged text or a file is no drop target.
 */
const DRAG_PREFIX = "application/x-turnierwand-";
const listIds = new WeakMap();
let nextListId = 1;
function dragType(list) {
  if (!listIds.has(list)) listIds.set(list, nextListId++);
  return `${DRAG_PREFIX}list-${listIds.get(list)}`;
}
const TEAM_DRAG_TYPE = `${DRAG_PREFIX}team`;
const carries = (event, type) => [...(event.dataTransfer?.types ?? [])].includes(type);

/** Drag and drop between items of one list, in addition to the buttons. */
function draggable(node, list, i, rerender) {
  const type = dragType(list);
  node.setAttribute("draggable", "true");
  node.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData(type, String(i));
    event.dataTransfer.effectAllowed = "move";
    node.classList.add("dragging");
  });
  node.addEventListener("dragend", () => node.classList.remove("dragging"));
  node.addEventListener("dragover", (event) => {
    if (!carries(event, type)) return;
    event.preventDefault();
    node.classList.add("drop-target");
  });
  node.addEventListener("dragleave", () => node.classList.remove("drop-target"));
  node.addEventListener("drop", (event) => {
    node.classList.remove("drop-target");
    if (!carries(event, type)) return;
    event.preventDefault();
    const raw = event.dataTransfer.getData(type);
    const from = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isInteger(from) || from < 0 || from >= list.length || from === i) return;
    const [item] = list.splice(from, 1);
    list.splice(i, 0, item);
    rerender();
  });
  return node;
}

const groupStage = () =>
  [...snap.state.stages].filter((s) => s.kind === "group").sort((a, b) => a.order - b.order)[0];
const laterStages = () => {
  const first = groupStage();
  return snap.state.stages.filter((s) => !first || s.id !== first.id);
};

// ---------------------------------------------------------------------------------------------
// Step: settings

function renderSettings() {
  const tour = snap.tournament;
  const settings = snap.state.settings;
  draft.tiebreak ??= [...settings.tiebreakOrder];
  const order = draft.tiebreak;
  const form = h("form", { class: "form" });
  const rerenderList = () => fill(listNode, tiebreakItems());
  const tiebreakItems = () =>
    order.map((c, i) =>
      draggable(
        h(
          "li",
          { class: "sortable" },
          h("span", { class: "handle", "aria-hidden": "true", text: "⋮⋮" }),
          h("span", { class: "grow", text: t.criteria[c] }),
          moveButtons(order, i, rerenderList, t.criteria[c]),
          button(
            t.common.remove,
            () => {
              order.splice(i, 1);
              rerenderList();
              fill(addNode, addControl());
            },
            "button ghost small",
            { disabled: order.length === 1 },
          ),
        ),
        order,
        i,
        rerenderList,
      ),
    );
  const listNode = h(
    "ol",
    { class: "sortable-list", "aria-label": t.settings.tiebreak },
    tiebreakItems(),
  );
  const addControl = () => {
    const missing = CRITERIA.filter((c) => !order.includes(c));
    if (missing.length === 0) return null;
    const select = h(
      "select",
      { "aria-label": t.settings.addCriterion },
      missing.map((c) => h("option", { value: c, text: t.criteria[c] })),
    );
    return h(
      "span",
      { class: "inline" },
      select,
      button(
        t.settings.addCriterion,
        () => {
          order.push(select.value);
          rerenderList();
          fill(addNode, addControl());
        },
        "button ghost",
      ),
    );
  };
  const addNode = h("div", {}, addControl());

  fill(
    form,
    h("h2", { text: t.steps.settings }),
    h(
      "div",
      { class: "grid-form" },
      field(
        t.admin.name,
        input({ name: "name", required: true, maxlength: 120, value: tour.name }),
      ),
      field(t.admin.date, input({ name: "date", type: "date", required: true, value: tour.date })),
      field(
        t.admin.startTime,
        input({
          name: "time",
          type: "time",
          required: true,
          value: settings.startAt.slice(11, 16),
        }),
      ),
      field(t.admin.venue, input({ name: "venue", maxlength: 120, value: tour.venue ?? "" })),
      field(
        t.settings.timezone,
        input({ name: "timezone", required: true, value: settings.timezone }),
      ),
    ),
    h("h3", { text: t.settings.points }),
    h(
      "div",
      { class: "grid-form narrow-fields" },
      field(
        t.settings.win,
        input({
          name: "win",
          type: "number",
          min: 0,
          max: 10,
          required: true,
          value: settings.points.win,
        }),
      ),
      field(
        t.settings.draw,
        input({
          name: "draw",
          type: "number",
          min: 0,
          max: 10,
          required: true,
          value: settings.points.draw,
        }),
      ),
      field(
        t.settings.loss,
        input({
          name: "loss",
          type: "number",
          min: 0,
          max: 10,
          required: true,
          value: settings.points.loss,
        }),
      ),
    ),
    h("h3", { text: t.settings.tiebreak }),
    h("p", { class: "hint", text: t.settings.tiebreakHint }),
    listNode,
    addNode,
    issueList(issuesFor((i) => i.code === "emptyTiebreakOrder" || i.code === "duplicateCriterion")),
    h("h3", { text: t.settings.sponsor }),
    h(
      "div",
      { class: "grid-form" },
      field(
        t.settings.sponsorName,
        input({ name: "sponsorName", maxlength: 80, value: tour.sponsor?.name ?? "" }),
      ),
      field(
        t.settings.sponsorLogo,
        input({
          name: "sponsorLogo",
          type: "url",
          pattern: "https://.*",
          maxlength: 500,
          value: tour.sponsor?.logoUrl ?? "",
        }),
      ),
    ),
    h(
      "label",
      { class: "check" },
      input({ type: "checkbox", name: "hideRanking", checked: tour.hideRanking }),
      h(
        "span",
        {},
        h("strong", { text: t.settings.hideRanking }),
        h("small", { class: "hint", text: t.settings.hideRankingHint }),
      ),
    ),
    h(
      "div",
      { class: "form-actions" },
      h("button", { type: "submit", class: "button", text: t.common.save }),
    ),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const text = (name) => formText(data, name).trim();
    const sponsorName = text("sponsorName");
    const details = {
      type: "updateDetails",
      name: text("name"),
      date: text("date"),
      venue: text("venue") || null,
      sponsor: sponsorName ? { name: sponsorName, logoUrl: text("sponsorLogo") || null } : null,
      hideRanking: data.get("hideRanking") === "on",
    };
    const same =
      details.name === tour.name &&
      details.date === tour.date &&
      details.venue === tour.venue &&
      JSON.stringify(details.sponsor) === JSON.stringify(tour.sponsor) &&
      details.hideRanking === tour.hideRanking;
    if (!same && !(await send(details, { quiet: true }))) return;
    const next = {
      points: {
        win: Number(data.get("win")),
        draw: Number(data.get("draw")),
        loss: Number(data.get("loss")),
      },
      tiebreakOrder: order,
      timezone: text("timezone"),
      startAt: `${text("date")}T${text("time")}`,
    };
    const current = snap.state.settings;
    const unchanged =
      JSON.stringify(next) ===
      JSON.stringify({
        points: current.points,
        tiebreakOrder: current.tiebreakOrder,
        timezone: current.timezone,
        startAt: current.startAt,
      });
    if (!unchanged && !(await send({ type: "updateSettings", settings: next }, { quiet: true })))
      return;
    draft = {};
    render();
    notice(t.common.saved, "ok");
  });
  return form;
}

// ---------------------------------------------------------------------------------------------
// Step: teams

/**
 * Team writes run one after the other, so a quick second rename carries the version of the
 * first. A rename is optimistic: the list shows it at once and takes it back if refused.
 */
let teamWrites = Promise.resolve();
const queueTeamWrite = (write) => (teamWrites = teamWrites.then(write));

const teamsInGroups = () =>
  new Set(
    snap.state.groups.flatMap((g) =>
      g.entrants.filter((e) => e.kind === "team").map((e) => e.teamId),
    ),
  );

/** Puts a team's names into the snapshot and into its row. */
function showTeam(team) {
  snap = {
    ...snap,
    state: { ...snap.state, teams: snap.state.teams.map((x) => (x.id === team.id ? team : x)) },
  };
  showTeamRow(team);
}

/**
 * Shows the teams of a live update, e.g. a rename by another organiser. Rows keep what the
 * organiser types; a changed team list draws the step again unless a field has the focus.
 */
function syncTeamRows() {
  const shown = [...document.querySelectorAll("[data-team-row]")].map((r) => r.dataset.teamRow);
  const same = shown.join("\n") === snap.state.teams.map((x) => x.id).join("\n");
  if (!same) {
    if (!slot("step").contains(document.activeElement)) render();
    return;
  }
  for (const team of snap.state.teams) showTeamRow(team);
}

/** Writes a team's names into its row, except into the field the organiser types in. */
function showTeamRow(team) {
  const row = document.querySelector(`[data-team-row="${CSS.escape(team.id)}"]`);
  if (!row) return;
  for (const [selector, value] of [
    [".team-name", team.name],
    [".team-short", team.shortName ?? ""],
  ]) {
    const node = row.querySelector(selector);
    if (node !== document.activeElement) node.value = value;
  }
  row
    .querySelector(".team-name")
    .setAttribute("aria-label", fmt(t.teams.name, { team: team.name }));
  row
    .querySelector(".team-short")
    .setAttribute("aria-label", fmt(t.teams.shortName, { team: team.name }));
}

/**
 * Renames a team in one request. With `undoable`, a toast offers to take it back; the undo is
 * the same request with the old names.
 */
async function renameTeam(before, after, { undoable }) {
  showTeam(after);
  if (undoable) {
    toast({
      text: fmt(t.teams.renamed, { from: teamLabel(before), to: teamLabel(after) }),
      action: { label: t.teams.undo, run: () => renameTeam(after, before, { undoable: false }) },
    });
  }
  const answer = await queueTeamWrite(() =>
    send(
      {
        type: "renameTeam",
        teamId: after.id,
        name: after.name,
        shortName: after.shortName ?? null,
      },
      { quiet: true, reload: false },
    ),
  );
  if (!answer) {
    // Refused or not sent: show the old names, then whatever the room holds now.
    showTeam(before);
    await reload();
    const stored = snap.state.teams.find((x) => x.id === after.id);
    if (stored) showTeam(stored);
    return;
  }
  if (!undoable) toast({ text: t.teams.undone });
}

/** The problem with a row's input, or null. */
function rowProblem(team, name) {
  if (name === "") return t.teams.nameRequired;
  return nameTaken(snap.state.teams, name, team.id) ? t.teams.duplicate : null;
}

function teamRow(team, inGroup) {
  const error = h("p", { class: "field-error", role: "alert", hidden: true });
  const nameInput = input({
    class: "inline-edit team-name",
    value: team.name,
    maxlength: 80,
    required: true,
    autocomplete: "off",
    enterkeyhint: "done",
    "aria-label": fmt(t.teams.name, { team: team.name }),
  });
  const shortInput = input({
    class: "inline-edit team-short",
    value: team.shortName ?? "",
    maxlength: 12,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.teams.shortPlaceholder,
    "aria-label": fmt(t.teams.shortName, { team: team.name }),
  });
  const current = () => snap.state.teams.find((x) => x.id === team.id) ?? team;
  const check = () => {
    const problem = rowProblem(current(), nameInput.value.trim());
    error.hidden = problem === null;
    error.textContent = problem ?? "";
    nameInput.setAttribute("aria-invalid", problem === null ? "false" : "true");
    return problem === null;
  };
  const save = () => {
    const before = current();
    const name = nameInput.value.trim();
    const shortName = shortInput.value.trim();
    if (!check()) return;
    if (name === before.name && shortName === (before.shortName ?? "")) return;
    const after = shortName ? { id: team.id, name, shortName } : { id: team.id, name };
    void renameTeam(before, after, { undoable: true });
  };
  for (const node of [nameInput, shortInput]) {
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (check()) node.blur();
      } else if (event.key === "Escape") {
        nameInput.value = current().name;
        shortInput.value = current().shortName ?? "";
        check();
        node.blur();
      }
    });
    node.addEventListener("change", save);
  }
  nameInput.addEventListener("input", check);
  // A team in a group cannot go: the hint under the list says how.
  const remove = inGroup
    ? null
    : h("button", {
        type: "button",
        class: "icon-button",
        text: "×",
        "aria-label": fmt(t.teams.remove, { team: team.name }),
        title: fmt(t.teams.remove, { team: team.name }),
        onClick: async () => {
          const teams = snap.state.teams.filter((x) => x.id !== team.id);
          const removed = await queueTeamWrite(() =>
            send({ type: "setTeams", teams }, { quiet: true }),
          );
          if (removed) render();
        },
      });
  return h(
    "li",
    { class: "team-row", "data-team-row": team.id },
    h("div", { class: "team-row-fields" }, nameInput, shortInput, remove),
    error,
  );
}

function addTeamsForm() {
  const area = h("textarea", {
    name: "teams",
    rows: snap.state.teams.length === 0 ? 10 : 3,
    autocomplete: "off",
  });
  const error = h("p", { class: "field-error", role: "alert", hidden: true });
  const form = h(
    "form",
    { class: "form add-teams" },
    field(t.teams.add, area, h("small", { class: "hint", text: t.teams.addHint })),
    error,
    h(
      "div",
      { class: "form-actions" },
      h("button", { type: "submit", class: "button", text: t.teams.addButton }),
    ),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const added = addTeams(snap.state.teams, area.value);
    error.hidden = added.ok;
    if (!added.ok) {
      error.textContent = fmt(t.teams.duplicates, { names: added.duplicates.join(", ") });
      return;
    }
    if (added.teams.length === snap.state.teams.length) return;
    const saved = await queueTeamWrite(() =>
      send({ type: "setTeams", teams: added.teams }, { quiet: true }),
    );
    if (saved) render();
  });
  return form;
}

function renderTeams() {
  const teams = snap.state.teams;
  const inGroups = teamsInGroups();
  const teamIds = new Set(teams.map((x) => x.id));
  return h(
    "div",
    { class: "form" },
    h("h2", { text: t.steps.teams }),
    teams.length === 0
      ? h("p", { class: "muted", text: t.teams.empty })
      : [
          h("p", { class: "hint", text: t.teams.editHint }),
          h("p", { class: "hint", text: fmt(t.teams.count, { n: teams.length }) }),
          h(
            "ol",
            { class: "team-list", "aria-label": t.steps.teams },
            teams.map((team) => teamRow(team, inGroups.has(team.id))),
          ),
          inGroups.size > 0 ? h("p", { class: "hint", text: t.teams.inGroup }) : null,
        ],
    issueList(
      issuesFor(
        (i) => teamIds.has(i.subject) || i.code === "unknownTeam" || i.code === "teamInTwoGroups",
      ),
    ),
    addTeamsForm(),
  );
}

// ---------------------------------------------------------------------------------------------
// Step: groups

function stageForm(stage, defaults, onSave, title, withLegs) {
  const s = stage ?? defaults;
  const form = h(
    "form",
    { class: "form" },
    h("h3", { text: title }),
    h(
      "div",
      { class: "grid-form narrow-fields" },
      field(
        t.groups.matchMinutes,
        input({
          name: "matchMinutes",
          type: "number",
          min: 1,
          max: 240,
          required: true,
          value: s.matchMinutes,
        }),
      ),
      field(
        t.groups.pauseMinutes,
        input({
          name: "pauseMinutes",
          type: "number",
          min: 0,
          max: 240,
          required: true,
          value: s.pauseMinutes,
        }),
      ),
      field(
        t.groups.fields,
        input({ name: "fields", type: "number", min: 1, max: 32, required: true, value: s.fields }),
      ),
    ),
    withLegs
      ? h(
          "label",
          { class: "check" },
          input({ type: "checkbox", name: "legs", checked: s.legs === 2 }),
          h("span", { text: t.groups.legs }),
        )
      : null,
    h(
      "div",
      { class: "form-actions" },
      h("button", { type: "submit", class: "button ghost", text: t.groups.saveStage }),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    void onSave({
      matchMinutes: Number(data.get("matchMinutes")),
      pauseMinutes: Number(data.get("pauseMinutes")),
      fields: Number(data.get("fields")),
      ...(withLegs ? { legs: data.get("legs") === "on" ? 2 : 1 } : {}),
    });
  });
  return form;
}

/** Replaces or adds one stage and keeps the others. */
async function saveStage(stage) {
  const stages = snap.state.stages.filter((s) => s.id !== stage.id);
  return send({ type: "setStages", stages: [...stages, stage].sort((a, b) => a.order - b.order) });
}

function renderGroups() {
  const stage = groupStage();
  const parts = [h("h2", { text: t.steps.groups })];
  parts.push(
    stageForm(
      stage,
      { matchMinutes: 12, pauseMinutes: 2, fields: 2, legs: 1 },
      async (values) => {
        if (
          await saveStage({
            id: stage?.id ?? "groups",
            kind: "group",
            order: stage?.order ?? 1,
            ...values,
          })
        )
          render();
      },
      t.groups.stage,
      true,
    ),
  );
  if (!stage) return h("div", {}, parts);

  const groups = snap.state.groups.filter((g) => g.stageId === stage.id);
  if (!draft.assign) {
    draft.count = Math.max(groups.length, 1);
    draft.assign = new Map();
    groups.forEach((g, i) => {
      for (const e of g.entrants) if (e.kind === "team") draft.assign.set(e.teamId, i);
    });
  }
  const teams = snap.state.teams;
  const board = h("div", { class: "group-board" });
  const redraw = () => fill(board, boardContent());
  const assignTo = (teamIdValue, groupIndex) => {
    if (groupIndex < 0) draft.assign.delete(teamIdValue);
    else draft.assign.set(teamIdValue, groupIndex);
    redraw();
  };
  const chip = (team) => {
    const current = draft.assign.get(team.id) ?? -1;
    const select = h(
      "select",
      {
        "aria-label": fmt(t.groups.moveTo, { team: team.name }),
        onChange: (event) => assignTo(team.id, Number(event.target.value)),
      },
      h("option", { value: -1, text: t.groups.unassigned }),
      Array.from({ length: draft.count }, (_, i) =>
        h("option", { value: i, text: fmt(t.groups.groupName, { letter: LETTERS[i] }) }),
      ),
    );
    select.value = String(current);
    const node = h(
      "li",
      { class: "chip", draggable: "true" },
      h("span", { text: team.name }),
      select,
    );
    node.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData(TEAM_DRAG_TYPE, team.id);
      node.classList.add("dragging");
    });
    node.addEventListener("dragend", () => node.classList.remove("dragging"));
    return node;
  };
  const dropZone = (groupIndex, title, members, extra) => {
    const zone = h(
      "section",
      { class: "group-box", "aria-label": title },
      h("h3", {}, title, h("span", { class: "tag", text: String(members.length) })),
      h("ul", { class: "chips" }, members.map(chip)),
      extra,
    );
    zone.addEventListener("dragover", (event) => {
      if (!carries(event, TEAM_DRAG_TYPE)) return;
      event.preventDefault();
      zone.classList.add("drop-target");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("drop-target"));
    zone.addEventListener("drop", (event) => {
      zone.classList.remove("drop-target");
      if (!carries(event, TEAM_DRAG_TYPE)) return;
      event.preventDefault();
      const teamId = event.dataTransfer.getData(TEAM_DRAG_TYPE);
      if (teams.some((x) => x.id === teamId)) assignTo(teamId, groupIndex);
    });
    return zone;
  };
  const boardContent = () => [
    ...Array.from({ length: draft.count }, (_, i) => {
      const id = groups[i]?.id;
      return dropZone(
        i,
        fmt(t.groups.groupName, { letter: LETTERS[i] }),
        teams.filter((x) => draft.assign.get(x.id) === i),
        issueList(issuesFor((issue) => id !== undefined && issue.subject === id)),
      );
    }),
    dropZone(
      -1,
      t.groups.unassigned,
      teams.filter((x) => !draft.assign.has(x.id)),
    ),
  ];
  redraw();

  const count = input({ type: "number", min: 1, max: 16, value: draft.count, name: "count" });
  count.addEventListener("change", () => {
    draft.count = Math.min(16, Math.max(1, Number(count.value) || 1));
    for (const [id, i] of draft.assign) if (i >= draft.count) draft.assign.delete(id);
    redraw();
  });
  const distribute = () => {
    // Snake order: 1st team to A, 2nd to B, ..., then back. Seeds spread over the groups.
    draft.assign = new Map();
    teams.forEach((team, i) => {
      const row = Math.floor(i / draft.count);
      const col = i % draft.count;
      draft.assign.set(team.id, row % 2 === 0 ? col : draft.count - 1 - col);
    });
    redraw();
  };
  const save = async () => {
    const hasPlan = snap.state.matches.some((m) => m.stageId === stage.id);
    if (hasPlan && !confirm(t.groups.replacesPlan)) return;
    const next = Array.from({ length: draft.count }, (_, i) => ({
      id: groups[i]?.id ?? LETTERS[i],
      stageId: stage.id,
      name: groups[i]?.name ?? fmt(t.groups.groupName, { letter: LETTERS[i] }),
      entrants: teams
        .filter((x) => draft.assign.get(x.id) === i)
        .map((x) => ({ kind: "team", teamId: x.id })),
    }));
    if (await send({ type: "setGroups", stageId: stage.id, groups: next })) {
      draft = {};
      render();
    }
  };
  parts.push(
    h(
      "div",
      { class: "toolbar" },
      field(t.groups.count, count),
      button(t.groups.distribute, distribute, "button ghost"),
    ),
    h("p", { class: "hint", text: t.groups.dragHint }),
    board,
    h("div", { class: "form-actions" }, button(t.groups.save, save)),
  );
  return h("div", {}, parts);
}

// ---------------------------------------------------------------------------------------------
// Step: schedule

function conflictText(c) {
  const number = (id) => snap.matches.find((m) => m.id === id)?.number ?? id;
  return fmt(t.schedule[c.kind] ?? c.kind, { match: number(c.matchId), other: number(c.detail) });
}

function renderSchedule() {
  const parts = [h("h2", { text: t.steps.schedule })];
  const stages = [...snap.state.stages].sort((a, b) => a.order - b.order);
  draft.order ??= {};
  for (const stage of stages) {
    const matches = snap.matches.filter((m) => m.stageId === stage.id);
    const title = stage.kind === "group" ? t.common.groupStage : t.finals.stage;
    const section = h("section", { class: "stage-block" });
    parts.push(section);
    const redraw = () => fill(section, stageContent());
    const stageContent = () => {
      const order = (draft.order[stage.id] ??= matches.map((m) => m.id));
      const byId = new Map(matches.map((m) => [m.id, m]));
      const conflicts = (snap.conflicts ?? []).filter((c) => byId.has(c.matchId));
      const conflictIds = new Set(conflicts.map((c) => c.matchId));
      const changed = order.some((id, i) => id !== matches[i]?.id);
      return [
        h("h3", { text: title }),
        stage.kind === "group"
          ? button(
              t.schedule.generate,
              async () => {
                if (matches.length && !confirm(t.schedule.replaces)) return;
                if (await send({ type: "generateGroupSchedule", stageId: stage.id })) {
                  delete draft.order[stage.id];
                  render();
                }
              },
              "button ghost",
            )
          : null,
        matches.length === 0
          ? h("p", { class: "muted", text: t.schedule.empty })
          : [
              h("p", { class: "hint", text: t.schedule.dragHint }),
              h(
                "div",
                { class: "table-wrap" },
                h(
                  "table",
                  { class: "data schedule-edit" },
                  h(
                    "thead",
                    {},
                    h(
                      "tr",
                      {},
                      h("th", { scope: "col", text: t.schedule.match }),
                      h("th", { scope: "col", text: t.schedule.time }),
                      h("th", { scope: "col", text: t.schedule.field }),
                      h("th", { scope: "col", text: t.schedule.group }),
                      h("th", { scope: "col", text: t.schedule.home }),
                      h("th", { scope: "col", text: t.schedule.away }),
                      h("th", { scope: "col", text: t.schedule.result }),
                      h("th", { scope: "col", class: "visually-hidden-text", text: t.common.up }),
                    ),
                  ),
                  h(
                    "tbody",
                    {},
                    order.map((id, i) => {
                      const m = byId.get(id);
                      if (!m) return null;
                      const issues = issuesFor((x) => x.subject === m.id);
                      return draggable(
                        h(
                          "tr",
                          { class: `sortable${conflictIds.has(m.id) ? " conflict" : ""}` },
                          h("td", { text: m.number }),
                          h("td", { text: changed ? "…" : timeOf(m.scheduledAt) }),
                          h("td", { text: changed ? "…" : m.field }),
                          h("td", { text: matchContext(snap, m) }),
                          h("td", { text: participantName(snap, m.home) }),
                          h("td", { text: participantName(snap, m.away) }),
                          h("td", {}, scoreText(m), issueList(issues)),
                          h(
                            "td",
                            { class: "row-buttons" },
                            moveButtons(
                              order,
                              i,
                              redraw,
                              fmt(t.common.matchNumber, { n: m.number }),
                            ),
                          ),
                        ),
                        order,
                        i,
                        redraw,
                      );
                    }),
                  ),
                ),
              ),
              h(
                "div",
                { class: "form-actions" },
                button(
                  t.schedule.saveOrder,
                  async () => {
                    if (await send({ type: "reorderMatches", stageId: stage.id, order })) {
                      delete draft.order[stage.id];
                      render();
                    }
                  },
                  "button",
                  { disabled: !changed },
                ),
              ),
              h("h4", { text: t.schedule.conflicts }),
              conflicts.length === 0
                ? h("p", { class: "muted", text: t.schedule.noConflicts })
                : h(
                    "ul",
                    { class: "issues" },
                    conflicts.map((c) => h("li", { class: "warning", text: conflictText(c) })),
                  ),
            ],
      ];
    };
    redraw();
  }
  if (stages.length === 0) parts.push(h("p", { class: "muted", text: t.schedule.empty }));
  return h("div", {}, parts);
}

// ---------------------------------------------------------------------------------------------
// Step: finals

function renderFinals() {
  const first = groupStage();
  const parts = [h("h2", { text: t.steps.finals })];
  if (!first) {
    parts.push(h("p", { class: "muted", text: t.schedule.empty }));
    return h("div", {}, parts);
  }
  const sourceGroups = snap.state.groups.filter((g) => g.stageId === first.id);
  const later = laterStages()[0];
  const laterMatches = later ? snap.matches.filter((m) => m.stageId === later.id) : [];
  if (later && laterMatches.length) {
    parts.push(h("p", { class: "hint", text: fmt(t.finals.current, { n: laterMatches.length }) }));
  }
  const kinds = [
    ["none", t.finals.none],
    ["placement", t.finals.placement, sourceGroups.length === 2 ? null : t.finals.needsTwo],
    ["semifinal", t.finals.semifinal, sourceGroups.length === 2 ? null : t.finals.needsTwo],
    ["quarterfinal", t.finals.quarterfinal, sourceGroups.length === 4 ? null : t.finals.needsFour],
    ["followUp", t.finals.followUp],
  ];
  const currentKind = later ? (later.kind === "group" ? "followUp" : "semifinal") : "none";
  const defaults = later ?? { matchMinutes: first.matchMinutes, pauseMinutes: 5, fields: 1 };
  const form = h(
    "form",
    { class: "form" },
    h(
      "fieldset",
      {},
      h("legend", { text: t.finals.kind }),
      kinds.map(([value, label, blocked]) =>
        h(
          "label",
          { class: "check" },
          input({
            type: "radio",
            name: "kind",
            value,
            checked: value === currentKind,
            disabled: Boolean(blocked),
          }),
          h("span", {}, label, blocked ? h("small", { class: "hint", text: ` ${blocked}` }) : null),
        ),
      ),
    ),
    h(
      "div",
      { class: "grid-form" },
      h(
        "label",
        { class: "check" },
        input({ type: "checkbox", name: "thirdPlace", checked: true }),
        h("span", { text: t.finals.thirdPlace }),
      ),
      h(
        "label",
        { class: "check" },
        input({ type: "checkbox", name: "placementsBelow" }),
        h("span", { text: t.finals.placementsBelow }),
      ),
      field(t.finals.ranks, input({ name: "ranks", value: "1,2", pattern: "[0-9 ,]+" })),
      field(
        t.finals.groupCount,
        input({ name: "groupCount", type: "number", min: 1, max: 8, value: 1 }),
      ),
    ),
    h(
      "div",
      { class: "grid-form narrow-fields" },
      field(
        t.groups.matchMinutes,
        input({
          name: "matchMinutes",
          type: "number",
          min: 1,
          max: 240,
          value: defaults.matchMinutes,
        }),
      ),
      field(
        t.groups.pauseMinutes,
        input({
          name: "pauseMinutes",
          type: "number",
          min: 0,
          max: 240,
          value: defaults.pauseMinutes,
        }),
      ),
      field(
        t.groups.fields,
        input({ name: "fields", type: "number", min: 1, max: 32, value: defaults.fields }),
      ),
    ),
    h(
      "div",
      { class: "form-actions" },
      h("button", { type: "submit", class: "button", text: t.finals.create }),
    ),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const kind = formText(data, "kind", "none");
    const timing = {
      matchMinutes: Number(data.get("matchMinutes")),
      pauseMinutes: Number(data.get("pauseMinutes")),
      fields: Number(data.get("fields")),
    };
    // One command replaces the whole final round: if the room refuses it, the old one stays.
    const groupIds = sourceGroups.map((g) => g.id);
    let round;
    if (kind === "none") {
      round = { kind: "none" };
    } else if (kind === "followUp") {
      const ranks = formText(data, "ranks", "1")
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((x) => Number.isInteger(x) && x > 0);
      const count = Math.max(1, Number(data.get("groupCount")) || 1);
      const names =
        count === 1
          ? [t.finals.roundName]
          : Array.from({ length: count }, (_, i) => `${t.finals.roundName} ${LETTERS[i]}`);
      round = {
        kind: "followUp",
        ...timing,
        ranks: ranks.length ? ranks : [1],
        names,
        ...(count === 1 ? { placesFrom: 1 } : {}),
      };
    } else {
      const bracket =
        kind === "placement"
          ? { kind, groupIds: groupIds.slice(0, 2) }
          : kind === "semifinal"
            ? {
                kind,
                groupIds: groupIds.slice(0, 2),
                thirdPlace: data.get("thirdPlace") === "on",
                placementsBelow: data.get("placementsBelow") === "on",
              }
            : { kind, groupIds: groupIds.slice(0, 4), thirdPlace: data.get("thirdPlace") === "on" };
      round = { kind: "bracket", ...timing, bracket };
    }
    const ok = await send({ type: "replaceFinalRound", sourceStageId: first.id, round });
    if (ok) render();
  });
  parts.push(form);
  return h("div", {}, parts);
}

// ---------------------------------------------------------------------------------------------
// Step: helper links

function linkBox(url) {
  const field = h("input", {
    readonly: true,
    value: url,
    class: "mono",
    "aria-label": t.helpers.label,
  });
  const copy = button(
    t.common.copy,
    async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = t.common.copied;
      } catch {
        field.select();
      }
    },
    "button ghost",
  );
  return h(
    "div",
    { class: "fresh-link" },
    h("p", { class: "hint", text: t.helpers.once }),
    h("div", { class: "copy-row" }, field, copy),
    h("div", { class: "qr" }, qrCode(url, 200)),
  );
}

function renderHelpers() {
  const form = h(
    "form",
    { class: "form inline-form" },
    field(t.helpers.label, input({ name: "label", required: true, maxlength: 60 })),
    h("button", { type: "submit", class: "button", text: t.helpers.create }),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const label = formText(new FormData(form), "label", "").trim();
    const answer = await send({ type: "rotateHelperLink", label });
    if (answer?.data?.token) {
      freshLink = { linkId: answer.data.linkId, url: `${location.origin}/h/${answer.data.token}` };
      render();
    }
  });
  const links = [...(snap.helperLinks ?? [])].reverse();
  return h(
    "div",
    {},
    h("h2", { text: t.steps.helpers }),
    h("p", { class: "hint", text: t.helpers.intro }),
    form,
    freshLink ? linkBox(freshLink.url) : null,
    links.length === 0
      ? h("p", { class: "muted", text: t.helpers.none })
      : h(
          "ul",
          { class: "link-list" },
          links.map((l) =>
            h(
              "li",
              { class: l.revokedAt ? "revoked" : "" },
              h("strong", { text: l.label }),
              h("span", {
                class: "hint",
                text: fmt(t.helpers.createdAt, {
                  time: new Date(l.createdAt).toLocaleString(document.documentElement.lang),
                }),
              }),
              h("span", {
                class: `badge ${l.revokedAt ? "draft" : "public"}`,
                text: l.revokedAt ? t.helpers.revoked : t.helpers.active,
              }),
              l.revokedAt
                ? null
                : button(
                    t.helpers.revoke,
                    async () => {
                      if (!confirm(fmt(t.helpers.revokeConfirm, { label: l.label }))) return;
                      if (await send({ type: "revokeHelperLink", linkId: l.id })) {
                        if (freshLink?.linkId === l.id) freshLink = null;
                        render();
                      }
                    },
                    "button ghost small",
                  ),
            ),
          ),
        ),
  );
}

// ---------------------------------------------------------------------------------------------
// Step: results

function scoreInputs(m, key, value) {
  return h(
    "span",
    { class: "score-inputs" },
    input({
      type: "number",
      min: 0,
      max: 99,
      name: `${key}-home`,
      value: value?.home ?? 0,
      "aria-label": `${t.schedule.home} ${fmt(t.common.matchNumber, { n: m.number })}`,
    }),
    ":",
    input({
      type: "number",
      min: 0,
      max: 99,
      name: `${key}-away`,
      value: value?.away ?? 0,
      "aria-label": `${t.schedule.away} ${fmt(t.common.matchNumber, { n: m.number })}`,
    }),
  );
}

function renderResults() {
  const rows = snap.matches.map((m) => {
    const row = h("tr", { class: m.status });
    const ready = m.home.kind === "team" && m.away.kind === "team";
    const read = (key) => ({
      home: Number(row.querySelector(`[name="${key}-home"]`).value),
      away: Number(row.querySelector(`[name="${key}-away"]`).value),
    });
    const actions = [];
    if (m.status === "scheduled") {
      actions.push(
        button(
          t.helper.start,
          async () => {
            if (await send({ type: "startMatch", matchId: m.id })) render();
          },
          "button small",
          { disabled: !ready },
        ),
      );
    } else {
      actions.push(
        button(
          t.results.setScore,
          async () => {
            if (await send({ type: "setScore", matchId: m.id, score: read("s") })) render();
          },
          "button ghost small",
        ),
      );
      if (m.score && m.score.home === m.score.away) {
        actions.push(
          button(
            t.helper.savePenalties,
            async () => {
              if (await send({ type: "setPenalties", matchId: m.id, penalties: read("p") }))
                render();
            },
            "button ghost small",
          ),
        );
      }
      if (m.status === "live") {
        actions.push(
          button(
            t.helper.finish,
            async () => {
              if (await send({ type: "finishMatch", matchId: m.id })) render();
            },
            "button small",
            { disabled: m.needsPenalties },
          ),
        );
      }
      actions.push(
        button(
          t.helper.undo,
          async () => {
            if (await send({ type: "undo", matchId: m.id })) render();
          },
          "button ghost small",
        ),
      );
    }
    fill(
      row,
      h("td", { text: m.number }),
      h("td", { text: timeOf(m.scheduledAt) }),
      h("td", { text: matchContext(snap, m) }),
      h("td", { text: participantName(snap, m.home) }),
      h("td", { text: participantName(snap, m.away) }),
      h(
        "td",
        {},
        m.status === "scheduled" ? "" : scoreInputs(m, "s", m.score),
        m.score && m.score.home === m.score.away
          ? h("span", { class: "pen" }, `${t.helper.penalties} `, scoreInputs(m, "p", m.penalties))
          : null,
        m.needsPenalties ? h("small", { class: "warn", text: t.helper.finishBlocked }) : null,
      ),
      h("td", { class: "row-buttons" }, actions),
    );
    return row;
  });
  return h(
    "div",
    {},
    h("h2", { text: t.steps.results }),
    h("p", { class: "hint", text: t.results.intro }),
    snap.matches.length === 0
      ? h("p", { class: "muted", text: t.schedule.empty })
      : h(
          "div",
          { class: "table-wrap" },
          h(
            "table",
            { class: "data results" },
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                [
                  t.schedule.match,
                  t.schedule.time,
                  t.schedule.group,
                  t.schedule.home,
                  t.schedule.away,
                  t.schedule.result,
                  "",
                ].map((x) => h("th", { scope: "col", text: x })),
              ),
            ),
            h("tbody", {}, rows),
          ),
        ),
  );
}

// ---------------------------------------------------------------------------------------------
// Step: decisions (lots, shoot-out after the group, place by hand)

function renderDecisions() {
  const parts = [h("h2", { text: t.steps.decisions })];
  // Lots.
  const needLots = snap.groups.filter((g) => g.table.rows.some((r) => r.needsDecider === "lots"));
  parts.push(
    h("h3", { text: t.decisions.lotsTitle }),
    snap.tournament.lotsDrawn
      ? h("p", { text: t.decisions.lotsDrawn })
      : [
          needLots.length
            ? h(
                "ul",
                { class: "issues" },
                needLots.map((g) =>
                  h("li", {
                    class: "warning",
                    text: fmt(t.decisions.lotsNeeded, { group: g.name }),
                  }),
                ),
              )
            : h("p", { class: "muted", text: t.decisions.lotsNotNeeded }),
          button(t.decisions.lotsDraw, async () => {
            if (!confirm(t.decisions.lotsConfirm)) return;
            if (await send({ type: "drawLots" })) render();
          }),
        ],
  );
  // Shoot-out after the group: one order per tied rank.
  parts.push(h("h3", { text: t.decisions.shootoutTitle }));
  draft.shootout ??= {};
  let any = false;
  for (const g of snap.groups) {
    const tied = g.table.rows.filter((r) => r.needsDecider === "shootout");
    const byRank = new Map();
    for (const r of tied) byRank.set(r.rank, [...(byRank.get(r.rank) ?? []), r.teamId]);
    if (g.shootout) {
      any = true;
      parts.push(
        h(
          "p",
          {},
          fmt(t.decisions.shootoutRecorded, {
            group: g.name,
            teams: g.shootout.map((id) => teamName(snap, id)).join(", "),
          }),
          " ",
          button(
            t.common.remove,
            async () => {
              if (await send({ type: "setShootout", groupId: g.id, teamIds: null })) render();
            },
            "button ghost small",
          ),
        ),
      );
    }
    for (const [rank, ids] of byRank) {
      any = true;
      const key = `${g.id}-${rank}`;
      const order = (draft.shootout[key] ??= [...ids]);
      const list = h("ol", { class: "sortable-list" });
      const redraw = () =>
        fill(
          list,
          order.map((id, i) =>
            h(
              "li",
              { class: "sortable" },
              h("span", { class: "grow", text: teamName(snap, id) }),
              moveButtons(order, i, redraw, teamName(snap, id)),
            ),
          ),
        );
      redraw();
      parts.push(
        h("p", {
          class: "warn",
          text: fmt(t.decisions.shootoutNeeded, {
            group: g.name,
            teams: ids.map((id) => teamName(snap, id)).join(", "),
          }),
        }),
        list,
        button(t.decisions.shootoutSave, async () => {
          if (await send({ type: "setShootout", groupId: g.id, teamIds: order })) {
            delete draft.shootout[key];
            render();
          }
        }),
      );
    }
  }
  if (!any) parts.push(h("p", { class: "muted", text: t.decisions.shootoutNone }));
  // Place by hand.
  const groups = snap.groups.filter((g) => g.table.rows.length > 0);
  if (groups.length) {
    const groupSelect = h(
      "select",
      { name: "group" },
      groups.map((g) => h("option", { value: g.id, text: g.name })),
    );
    const teamSelect = h("select", { name: "team" });
    const syncTeams = () => {
      const g = groups.find((x) => x.id === groupSelect.value) ?? groups[0];
      fill(
        teamSelect,
        g.table.rows.map((r) => h("option", { value: r.teamId, text: teamName(snap, r.teamId) })),
      );
    };
    groupSelect.addEventListener("change", syncTeams);
    syncTeams();
    const form = h(
      "form",
      { class: "form grid-form" },
      field(t.decisions.overrideGroup, groupSelect),
      field(t.decisions.overrideTeam, teamSelect),
      field(
        t.decisions.overrideRank,
        input({ name: "rank", type: "number", min: 1, max: 64, required: true, value: 1 }),
      ),
      field(t.decisions.overrideReason, input({ name: "reason", required: true, maxlength: 200 })),
      h(
        "div",
        { class: "form-actions" },
        h("button", { type: "submit", class: "button", text: t.decisions.overrideSave }),
      ),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const ok = await send({
        type: "setRankOverride",
        groupId: formText(data, "group"),
        teamId: formText(data, "team"),
        rank: Number(data.get("rank")),
        reason: formText(data, "reason").trim(),
      });
      if (ok) render();
    });
    parts.push(
      h("h3", { text: t.decisions.overrideTitle }),
      h("p", { class: "hint", text: t.decisions.overrideHint }),
      form,
    );
  }
  const overrides = snap.state.overrides ?? [];
  if (overrides.length) {
    parts.push(
      h("h4", { text: t.decisions.overrides }),
      h(
        "ul",
        { class: "link-list" },
        overrides.map((o) =>
          h(
            "li",
            {},
            h("strong", {
              text: `${snap.groups.find((g) => g.id === o.groupId)?.name ?? o.groupId}: ${o.rank}. ${teamName(snap, o.teamId)}`,
            }),
            h("span", { class: "hint", text: o.reason }),
            button(
              t.common.remove,
              async () => {
                if (
                  await send({
                    type: "setRankOverride",
                    groupId: o.groupId,
                    teamId: o.teamId,
                    rank: null,
                  })
                )
                  render();
              },
              "button ghost small",
            ),
          ),
        ),
      ),
    );
  }
  parts.push(
    issueList(issuesFor((i) => i.code === "overrideRejected" || i.code === "invalidShootout")),
  );
  return h("div", {}, parts);
}

// ---------------------------------------------------------------------------------------------
// Step: publish

function renderPublish() {
  const isPublic = snap.visibility === "public";
  const plan = `/t/${page.slug}`;
  const links = [
    [t.publish.plan, plan],
    [t.publish.tv, `${plan}/tv`],
    [t.publish.tvFull, `${plan}/tv?ansicht=voll`],
    [t.publish.print, `${plan}/print`],
    [t.publish.embed, `${plan}/embed?view=table`],
  ];
  return h(
    "div",
    {},
    h("h2", { text: t.steps.publish }),
    h("p", { text: isPublic ? t.publish.publicText : t.publish.draftText }),
    button(
      isPublic ? t.publish.makeDraft : t.publish.makePublic,
      async () => {
        if (await send({ type: "setVisibility", visibility: isPublic ? "draft" : "public" }))
          render();
      },
      isPublic ? "button ghost" : "button",
    ),
    h("h3", { text: t.publish.links }),
    h(
      "ul",
      { class: "link-list" },
      links.map(([label, path]) =>
        h(
          "li",
          {},
          h("strong", { text: label }),
          isPublic
            ? h("a", { href: withLang(path), text: path })
            : h("span", { class: "mono", text: path }),
        ),
      ),
    ),
    h("h3", { text: t.issues.title }),
    (snap.issues ?? []).length === 0
      ? h("p", { class: "muted", text: t.issues.none })
      : issueList(snap.issues),
  );
}

// ---------------------------------------------------------------------------------------------
// Step: audit log

async function loadAudit(more = false) {
  const before = more && audit.entries.length ? `&before=${audit.entries.at(-1).seq}` : "";
  const res = await api(`${base}/audit?limit=50${before}`);
  if (res.status !== 200) return;
  audit = {
    entries: more ? [...audit.entries, ...res.body.entries] : res.body.entries,
    done: res.body.entries.length < 50,
  };
  if (step === "audit") render();
}

function auditWho(actor) {
  if (actor.kind === "admin") return t.audit.organiser;
  const link = (snap.helperLinks ?? []).find((l) => l.id === actor.linkId);
  return fmt(t.audit.helper, { label: link?.label ?? "" });
}

function auditWhat(entry) {
  const match = snap.matches.find((m) => m.id === entry.subject);
  const subject = match ? fmt(t.common.matchNumber, { n: match.number }) : (entry.subject ?? "");
  const after =
    entry.after && typeof entry.after === "object" && "score" in entry.after && entry.after.score
      ? `${entry.after.score.home}:${entry.after.score.away}`
      : "";
  return [entry.type, subject, after].filter(Boolean).join(" · ");
}

function renderAudit() {
  if (audit.entries.length === 0 && !audit.loading) {
    audit.loading = true;
    void loadAudit();
  }
  return h(
    "div",
    {},
    h("h2", { text: t.steps.audit }),
    audit.entries.length === 0
      ? h("p", { class: "muted", text: t.audit.empty })
      : h(
          "div",
          { class: "table-wrap" },
          h(
            "table",
            { class: "data" },
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                [t.audit.at, t.audit.who, t.audit.what].map((x) =>
                  h("th", { scope: "col", text: x }),
                ),
              ),
            ),
            h(
              "tbody",
              {},
              audit.entries.map((e) =>
                h(
                  "tr",
                  {},
                  h("td", { text: new Date(e.at).toLocaleString(document.documentElement.lang) }),
                  h("td", { text: auditWho(e.actor) }),
                  h("td", { class: "mono", text: auditWhat(e) }),
                ),
              ),
            ),
          ),
        ),
    audit.done ? null : button(t.audit.more, () => void loadAudit(true), "button ghost"),
  );
}

// ---------------------------------------------------------------------------------------------
// Frame

const RENDERERS = {
  settings: renderSettings,
  teams: renderTeams,
  groups: renderGroups,
  schedule: renderSchedule,
  finals: renderFinals,
  helpers: renderHelpers,
  results: renderResults,
  decisions: renderDecisions,
  publish: renderPublish,
  audit: renderAudit,
};

function renderStatus() {
  const name = slot("name");
  if (name) name.textContent = snap.tournament.name;
  const vis = slot("visibility");
  if (vis) {
    fill(
      vis,
      h("span", {
        class: `badge ${snap.visibility}`,
        text: snap.visibility === "public" ? t.admin.public : t.admin.draft,
      }),
      " ",
      h("span", { class: "hint", text: dateText(snap.tournament.date) }),
    );
  }
  for (const link of document.querySelectorAll("[data-step]")) {
    if (link.dataset.step === step) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  }
}

function render() {
  renderStatus();
  const container = slot("step");
  container.dataset.stepCurrent = step;
  fill(container, RENDERERS[step]());
}

for (const link of document.querySelectorAll("[data-step]")) {
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    step = link.dataset.step;
    draft = {};
    notice("");
    history.pushState(null, "", link.getAttribute("href"));
    render();
    slot("step").focus?.();
  });
}
window.addEventListener("popstate", () => {
  step = stepFromUrl();
  draft = {};
  render();
});

wireLogout();
slot("step").setAttribute("tabindex", "-1");
render();
connectLive({
  wsPath: `${base}/ws`,
  pollPath: `${base}/state`,
  version: snap.version,
  onSnapshot: (next) => {
    const changed = next.version !== snap.version;
    snap = next;
    renderStatus();
    if (changed && step === "teams") syncTeamRows();
    // Do not redraw a form the organiser is typing in; the next save uses the new version.
    if (
      changed &&
      !FORM_STEPS.has(step) &&
      !(step === "schedule" && Object.keys(draft.order ?? {}).length)
    ) {
      render();
    }
  },
  onStatus: (state) => showConnection(state, snap),
});

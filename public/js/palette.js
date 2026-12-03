// The organiser command palette: Cmd+K or Ctrl+K (also "/") opens a search over tournaments,
// pages and actions; "g t" goes to all tournaments, "g a" to the audit log of the open
// tournament, "?" lists the shortcuts. Only on pages with the organiser bar: the helper page and
// the TV view never load this module, and a public page reached without reload has no organiser
// bar, so the keys do nothing there.
//
// Accessibility: a modal `<dialog>` (the page behind it is inert, Escape closes it), a combobox
// with a listbox (arrow keys, Enter, `aria-activedescendant`), Tab stays inside the dialog, and
// the focus goes back to where it was.

import { api, h, readData, t, withLang } from "./core.js";
import { navigate } from "./nav.js";
import { HOME, OPEN_STEP_EVENT, STEPS } from "./detail/structure.js";
import { filterItems, isTyping, shortcuts } from "./palette-core.js";

const text = t.palette ?? {};
const keys = shortcuts({ "g t": "tournaments", "g a": "audit", "?": "help", "/": "open" });

/** Tournaments of the org, loaded on the first open and again after a minute. */
let tournaments = { at: 0, list: /** @type {any[]} */ ([]) };

const organiserBar = () => document.querySelector("header.topbar[data-role]");
const isAdmin = () => organiserBar()?.getAttribute("data-role") === "admin";

/** The open tournament of the wizard, or null. */
function currentTournament() {
  const page = readData("turnierwand-page");
  return document.querySelector("[data-slot=step]") && page?.slug ? page.slug : null;
}

async function loadTournaments() {
  if (Date.now() - tournaments.at < 60_000) return;
  const res = await api("/api/v1/admin/tournaments");
  if (res.status === 200) tournaments = { at: Date.now(), list: res.body.tournaments ?? [] };
}

/** Asks the organiser page to open a step. */
function openStep(step) {
  document.dispatchEvent(new CustomEvent(OPEN_STEP_EVENT, { detail: { step } }));
}

/** Everything the palette offers on this page. */
function items() {
  const list = [];
  const go = (path) => () => void navigate(withLang(path));
  for (const x of tournaments.list) {
    list.push({
      group: text.groupTournaments,
      label: x.name,
      keywords: `${x.slug} ${x.date ?? ""} ${x.venue ?? ""}`,
      run: go(`/admin/t/${x.slug}`),
    });
  }
  list.push({ group: text.groupPages, label: text.tournaments, run: go("/admin") });
  const slug = currentTournament();
  if (slug) {
    const steps = [[HOME, t.detail.backToOverview], ...STEPS.map((step) => [step, t.steps[step]])];
    for (const [step, label] of steps) {
      list.push({ group: text.groupPages, label, run: () => openStep(step) });
    }
    // Public views open normally: the TV view is a page of its own (nav.js).
    const open = (path) => () => location.assign(withLang(path));
    list.push({ group: text.groupPages, label: text.publicPlan, run: go(`/t/${slug}`) });
    list.push({ group: text.groupPages, label: text.tv, run: open(`/t/${slug}/tv`) });
    list.push({ group: text.groupPages, label: text.print, run: go(`/t/${slug}/print`) });
  }
  if (isAdmin()) list.push({ group: text.groupPages, label: text.speed, run: go("/admin/speed") });
  list.push({
    group: text.groupActions,
    label: text.newTournament,
    run: async () => {
      if (!document.querySelector('form[data-form="create"]')) await navigate(withLang("/admin"));
      /** @type {HTMLInputElement | null} */ (
        document.querySelector('form[data-form="create"] input[name="name"]')
      )?.focus();
    },
  });
  const language = document.querySelector(".page-footer a[hreflang]");
  if (language) {
    list.push({
      group: text.groupActions,
      label: text.language,
      run: () => location.assign(/** @type {HTMLAnchorElement} */ (language).href),
    });
  }
  list.push({ group: text.groupActions, label: text.shortcuts, run: () => showHelp() });
  list.push({
    group: text.groupActions,
    label: text.logout,
    run: () =>
      /** @type {HTMLElement | null} */ (document.querySelector('[data-action="logout"]'))?.click(),
  });
  return list;
}

/** A dialog that keeps Tab inside and gives the focus back when it closes. */
function dialog(className, label) {
  const node = h("dialog", { class: className, "aria-label": label });
  let returnTo = null;
  node.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const focusable = [...node.querySelectorAll("input, button, [tabindex='0']")];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      /** @type {HTMLElement} */ (last).focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      /** @type {HTMLElement} */ (first).focus();
    }
  });
  node.addEventListener("close", () => {
    if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus();
    returnTo = null;
  });
  // A click on the backdrop closes the dialog.
  node.addEventListener("click", (event) => {
    if (event.target === node) node.close();
  });
  return {
    node,
    open() {
      returnTo = document.activeElement;
      if (!node.isConnected) document.body.append(node);
      if (!node.open) node.showModal();
    },
  };
}

// ---------------------------------------------------------------------------------- palette

const listId = "palette-list";
const input = h("input", {
  type: "text",
  class: "palette-input",
  role: "combobox",
  "aria-expanded": "true",
  "aria-controls": listId,
  "aria-autocomplete": "list",
  "aria-label": text.label,
  placeholder: text.placeholder,
  autocomplete: "off",
  spellcheck: "false",
});
const listbox = h("ul", {
  class: "palette-list",
  role: "listbox",
  id: listId,
  "aria-label": text.title,
});
const palette = dialog("palette", text.title);
palette.node.append(
  h(
    "div",
    { class: "palette-head" },
    input,
    h("button", {
      type: "button",
      class: "button ghost small",
      text: text.close,
      onClick: () => palette.node.close(),
    }),
  ),
  listbox,
);

let shown = [];
let active = 0;

function renderList() {
  shown = filterItems(items(), input.value, 40);
  active = Math.min(active, Math.max(shown.length - 1, 0));
  const rows = [];
  let group = "";
  shown.forEach((item, i) => {
    if (item.group !== group) {
      group = item.group;
      rows.push(h("li", { role: "presentation", class: "palette-group", text: group }));
    }
    rows.push(
      h("li", {
        role: "option",
        id: `palette-option-${i}`,
        class: "palette-option",
        "aria-selected": i === active ? "true" : "false",
        text: item.label,
        onClick: () => choose(i),
        onPointermove: () => {
          if (active !== i) {
            active = i;
            markActive();
          }
        },
      }),
    );
  });
  if (shown.length === 0) rows.push(h("li", { class: "palette-empty muted", text: text.empty }));
  listbox.replaceChildren(...rows);
  markActive();
}

function markActive() {
  for (const option of listbox.querySelectorAll("[role=option]")) {
    option.setAttribute(
      "aria-selected",
      option.id === `palette-option-${active}` ? "true" : "false",
    );
  }
  const current = shown.length ? `palette-option-${active}` : "";
  if (current) input.setAttribute("aria-activedescendant", current);
  else input.removeAttribute("aria-activedescendant");
  document.getElementById(current)?.scrollIntoView({ block: "nearest" });
}

function choose(i) {
  const item = shown[i];
  if (!item) return;
  palette.node.close();
  void item.run();
}

input.addEventListener("input", () => {
  active = 0;
  renderList();
});
input.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (shown.length === 0) return;
    active = (active + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
    markActive();
  } else if (event.key === "Enter") {
    event.preventDefault();
    choose(active);
  }
});

function openPalette() {
  input.value = "";
  active = 0;
  renderList();
  palette.open();
  input.focus();
  void loadTournaments().then(() => {
    if (palette.node.open) renderList();
  });
}

// ---------------------------------------------------------------------------------- help

const help = dialog("palette palette-help", text.shortcuts);
const kbd = (...parts) =>
  h(
    "span",
    { class: "keys" },
    parts.map((p) => h("kbd", { text: p })),
  );
help.node.append(
  h(
    "div",
    { class: "palette-head" },
    h("h2", { text: text.shortcuts }),
    h("button", {
      type: "button",
      class: "button ghost small",
      text: text.close,
      onClick: () => help.node.close(),
    }),
  ),
  h(
    "dl",
    { class: "palette-keys" },
    [
      [kbd("Ctrl", "K"), text.shortcutPalette],
      [kbd("/"), text.shortcutSearch],
      [h("span", {}, kbd("g"), ` ${text.followedBy} `, kbd("t")), text.shortcutTournaments],
      [h("span", {}, kbd("g"), ` ${text.followedBy} `, kbd("a")), text.shortcutAudit],
      [kbd("?"), text.shortcutHelp],
    ].map(([keysNode, label]) => h("div", {}, h("dt", {}, keysNode), h("dd", { text: label }))),
  ),
);

function showHelp() {
  if (palette.node.open) palette.node.close();
  help.open();
  /** @type {HTMLElement | null} */ (help.node.querySelector("button"))?.focus();
}

// ---------------------------------------------------------------------------------- keys

document.addEventListener("click", (event) => {
  const node = event.target;
  if (node instanceof Element && node.closest('[data-action="palette"]')) openPalette();
});

document.addEventListener("keydown", (event) => {
  if (!organiserBar() || event.defaultPrevented || event.isComposing) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (palette.node.open) palette.node.close();
    else openPalette();
    return;
  }
  if (palette.node.open || help.node.open) return;
  if (event.metaKey || event.ctrlKey || event.altKey || isTyping(document.activeElement)) return;
  const action = keys.press(event.key, event.timeStamp);
  if (!action) return;
  event.preventDefault();
  if (action === "open") openPalette();
  else if (action === "help") showHelp();
  else if (action === "tournaments") void navigate(withLang("/admin"));
  else if (action === "audit") openStep("audit");
});

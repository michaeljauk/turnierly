// The hall view: live and next matches per field, the group tables and the plan on a TV. If
// "now" and the tables fit side by side at the readable size, they stay on screen. Otherwise one
// panel at a time shows full screen and the panels rotate (tv-panels.js).

import { fill, fmt, h, slot, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import {
  changedScores,
  createRotation,
  fieldLanes,
  PANEL_MS,
  panelSequence,
  splitPages,
} from "./tv-panels.js";
import { groupTables, matchList, qrCode } from "./views.js";

/** Edge of the QR code in pixels of its drawing; the style sheet sets its size on the screen. */
const QR_PX = 168;

const PANELS = ["now", "tables", "plan"];
const panelNode = (kind) => slot(`panel-${kind}`);
const overflows = (node) => node.scrollHeight > node.clientHeight + 1;

/** One field: what runs, what comes next. */
function laneNode(snapshot, lane, withField) {
  const matches = (list, empty) =>
    matchList(snapshot, list, emptyText(snapshot, empty, t.plan), { short: true });
  return h(
    "section",
    { class: lane.live.length > 0 ? "lane" : "lane lane-idle" },
    withField
      ? h("h3", { class: "lane-field", text: fmt(t.common.field, { n: lane.field }) })
      : null,
    h(
      "div",
      { class: "lane-live" },
      h("h4", { class: "lane-label", text: t.plan.liveNow }),
      matches(lane.live, "noLive"),
    ),
    h(
      "div",
      { class: "lane-next" },
      h("h4", { class: "lane-label", text: t.plan.next }),
      matches(lane.next ? [lane.next] : [], "noNext"),
    ),
  );
}

/**
 * The hall view. `plan` draws the plan panel (tv-plan.js). `scrolls()` is true on a phone, where
 * the page scrolls: everything shows below each other and nothing rotates.
 *
 * @param {{ plan: { render: (snapshot: object, force: boolean) => void }, scrolls: () => boolean }} view
 */
export function createHall({ plan, scrolls }) {
  let snapshot = null;
  let before = null;
  /** The group ids of each table page while the panels rotate. */
  let runs = [];

  const qr = slot("qr");
  if (qr) fill(qr, qrCode(qr.dataset.url, QR_PX));

  const rotation = createRotation({ show });

  /** Only the panels of `kinds` are on screen. */
  function showOnly(kinds) {
    for (const kind of PANELS) {
      const node = panelNode(kind);
      if (node) node.hidden = !kinds.includes(kind);
    }
  }

  function drawTables(groups) {
    const node = slot("tables");
    if (!node) return;
    fill(node, groupTables(snapshot, { compact: true, short: true, hints: true, groups }));
  }

  function drawProgress({ index, count }) {
    const bar = slot("progress");
    bar.style.setProperty("--panel-ms", `${PANEL_MS}ms`);
    fill(
      bar,
      Array.from({ length: count }, (_, i) => h("li", { class: i === index ? "on" : undefined })),
    );
  }

  function show(panel, state) {
    showOnly([panel.kind]);
    if (panel.kind === "tables") drawTables(runs[panel.page] ?? []);
    if (panel.kind === "plan") plan.render(snapshot, true);
    if (state.fresh) drawProgress(state);
  }

  function drawLanes() {
    const lanes = fieldLanes(snapshot.matches);
    const grid = h(
      "div",
      { class: "lanes" },
      lanes.map((lane) => laneNode(snapshot, lane, lanes.length > 1)),
    );
    grid.style.setProperty("--lanes", String(Math.max(1, lanes.length)));
    fill(
      slot("lanes"),
      lanes.length > 0
        ? grid
        : h("p", { class: "muted empty", text: emptyText(snapshot, "noNext", t.plan) }),
    );
  }

  /** The fewest pages of group tables that each fit the table panel, shown alone. */
  function tablePages(groups) {
    showOnly(["tables"]);
    for (let pages = 1; pages < groups.length; pages++) {
      const fits = splitPages(groups, pages).every((run) => {
        drawTables(run);
        return !overflows(panelNode("tables"));
      });
      if (fits) return pages;
    }
    return Math.max(1, groups.length);
  }

  return {
    /** Draws `next`; a goal in it puts the "now" panel on screen for a full cycle. */
    render(next) {
      const goal = before !== null && changedScores(before, next.matches).length > 0;
      snapshot = next;
      before = next.matches;
      const body = slot("hall");
      slot("foot-name").textContent = next.tournament.name;
      drawLanes();

      const hasTables = panelNode("tables") !== null;
      const groups = next.groups
        .filter((g) => (g.liveTable?.rows ?? g.table.rows).length > 0)
        .map((g) => g.id);
      body.dataset.rotation = "off";
      showOnly(hasTables ? ["now", "tables"] : scrolls() ? ["now", "plan"] : []);
      if (hasTables) drawTables(groups);
      else if (scrolls()) plan.render(snapshot, true);
      const fits = hasTables && !overflows(panelNode("now")) && !overflows(panelNode("tables"));
      if (fits || scrolls()) {
        rotation.stop();
        fill(slot("progress"));
        return;
      }
      body.dataset.rotation = "on";
      runs = hasTables ? splitPages(groups, tablePages(groups)) : [];
      rotation.set(panelSequence({ tablePages: runs.length }));
      if (goal) rotation.goal();
    },
  };
}

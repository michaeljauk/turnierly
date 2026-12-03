// The hall view: live and next matches per field, the group tables and the plan on a TV. If
// "now" and the tables fit side by side at the readable size, they stay on screen. Otherwise one
// panel at a time shows full screen and the panels rotate (tv-panels.js).

import { fill, fmt, h, scoreText, slot, participantName, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import {
  changedScores,
  createRotation,
  fieldLanes,
  layoutKey,
  PANEL_MS,
  pageOfField,
  panelSequence,
  splitPages,
  tickerMatches,
  tickerColumns,
} from "./tv-panels.js";
import { groupTables, matchList, qrCode } from "./views.js";

/** Edge of the QR code in pixels of its drawing; the style sheet sets its size on the screen. */
const QR_PX = 168;

const PANELS = ["now", "tables", "plan"];
const panelNode = (kind) => slot(`panel-${kind}`);
const overflows = (node) => node.scrollHeight > node.clientHeight + 1;

/** One field: what runs, what comes next. A field without a live match says only that it rests. */
function laneNode(snapshot, lane, withField) {
  const matches = (list, empty) =>
    matchList(snapshot, list, emptyText(snapshot, empty, t.plan), { short: true });
  const running = lane.live !== null;
  return h(
    "section",
    { class: running ? "lane" : "lane lane-idle" },
    withField
      ? h("h3", { class: "lane-field", text: fmt(t.common.field, { n: lane.field }) })
      : null,
    h(
      "div",
      { class: "lane-live" },
      running ? h("h4", { class: "lane-label", text: t.plan.liveNow }) : null,
      matches(lane.live ? [lane.live] : [], "noLive"),
    ),
    h(
      "div",
      { class: "lane-next" },
      h("h4", { class: "lane-label", text: t.plan.next }),
      matches(lane.next ? [lane.next] : [], "noNext"),
    ),
  );
}

/** One live match as a line of the ticker: field, names (may end in an ellipsis), score. */
function tickNode(snapshot, match) {
  const name = (side, participant) => {
    const text = participantName(snapshot, participant, true);
    return h("span", { class: `team ${side}`, title: text, text });
  };
  return h(
    "li",
    { class: "tick", "data-match": match.id },
    h("span", { class: "tick-field", text: fmt(t.plan.fieldShort, { n: match.field }) }),
    name("home", match.home),
    h("span", { class: "score", text: scoreText(match) }),
    name("away", match.away),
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
  /** The layout key of the snapshot on screen. */
  let drawn = null;
  /** The lanes of each "now" page while the panels rotate. */
  let laneRuns = [];
  /** The group ids of each table page while the panels rotate. */
  let runs = [];
  /** Whether lanes name their field: more than one field plays. */
  let namesFields = false;
  /** Which mark is on and how many there are, as drawn. */
  let progressDrawn = "";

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
    progressDrawn = `${index}/${count}`;
    const bar = slot("progress");
    bar.style.setProperty("--panel-ms", `${PANEL_MS}ms`);
    fill(
      bar,
      Array.from({ length: count }, (_, i) => h("li", { class: i === index ? "on" : undefined })),
    );
  }

  function show(panel, state) {
    showOnly([panel.kind]);
    const lanes = panel.kind === "now" ? (laneRuns[panel.page] ?? []) : [];
    if (panel.kind === "now") drawLanes(lanes);
    drawTicker(lanes);
    if (panel.kind === "tables") drawTables(runs[panel.page] ?? []);
    if (panel.kind === "plan") plan.render(snapshot, true);
    // The panel on screen shown again keeps its running mark, unless the marks changed under it.
    if (state.fresh || progressDrawn !== `${state.index}/${state.count}`) drawProgress(state);
  }

  /** The live matches that no lane of `shown` has on screen, in the footer. */
  function drawTicker(shown) {
    const node = slot("ticker");
    if (!node) return;
    const onScreen = shown.flatMap((lane) => (lane.live ? [lane.live] : []));
    const liveCount = snapshot.matches.filter((m) => m.status === "live").length;
    const columns = tickerColumns(liveCount);
    node.dataset.wrap = columns > 0 ? "on" : "off";
    node.style.setProperty("--tick-cols", String(Math.max(1, columns)));
    fill(
      node,
      tickerMatches(snapshot.matches, onScreen).map((match) => tickNode(snapshot, match)),
    );
  }

  function drawLanes(lanes) {
    const grid = h(
      "div",
      { class: lanes.length === 1 ? "lanes lanes-solo" : "lanes" },
      lanes.map((lane) => laneNode(snapshot, lane, namesFields)),
    );
    grid.style.setProperty("--lanes", String(Math.max(1, lanes.length)));
    fill(
      slot("lanes"),
      lanes.length > 0
        ? grid
        : h("p", { class: "muted empty", text: emptyText(snapshot, "noNext", t.plan) }),
    );
  }

  /** The fewest pages of `items` that each fit `panel`, shown alone. `draw` shows one page. */
  function fewestPages({ kind, items, draw }) {
    showOnly([kind]);
    for (let pages = 1; pages < items.length; pages++) {
      const fits = splitPages(items, pages).every((run) => {
        draw(run);
        return !overflows(panelNode(kind));
      });
      if (fits) return pages;
    }
    return Math.max(1, items.length);
  }

  return {
    /**
     * Draws `next`; a goal in it puts the lanes of that match on screen for a full cycle. A
     * snapshot that repeats the content on screen does nothing when `skipIfUnchanged` is set:
     * measuring the panels is the costly part. After a resize or late fonts, leave it unset.
     */
    render(next, { skipIfUnchanged = false } = {}) {
      const key = layoutKey(next);
      if (skipIfUnchanged && key === drawn) return;
      drawn = key;
      const scored = before === null ? [] : changedScores(before, next.matches);
      snapshot = next;
      before = next.matches;
      const body = slot("hall");
      slot("foot-name").textContent = next.tournament.name;
      const lanes = fieldLanes(next.matches);
      namesFields = lanes.length > 1;
      drawLanes(lanes);
      drawTicker(lanes);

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
        progressDrawn = "";
        fill(slot("progress"));
        return;
      }
      body.dataset.rotation = "on";
      laneRuns = splitPages(lanes, fewestPages({ kind: "now", items: lanes, draw: drawLanes }));
      runs =
        hasTables && groups.length > 0
          ? splitPages(groups, fewestPages({ kind: "tables", items: groups, draw: drawTables }))
          : [];
      rotation.set(panelSequence({ nowPages: laneRuns.length, tablePages: runs.length }));
      if (scored.length > 0) {
        const field = next.matches.find((m) => m.id === scored[0])?.field ?? 0;
        rotation.goal({ kind: "now", page: pageOfField(laneRuns, field) });
      }
    },
  };
}

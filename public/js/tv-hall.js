// The hall view: live and next matches per field, the group tables and the plan on a TV. If
// "now" and the tables fit side by side at the readable size, they stay on screen. Otherwise one
// panel at a time shows full screen and the panels rotate (tv-panels.js).

import { fill, h, scoreText, slot, participantName, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import { fieldLabel, fieldNounOf, fieldShort, hasSeveralFields } from "./fields.js";
import {
  changedScores,
  createRotation,
  fieldLanes,
  layoutKey,
  PANEL_MS,
  pageOfField,
  panelSequence,
  splitPages,
  tickerColumns,
  tickerFits,
  tickerMatches,
  tickerName,
} from "./tv-panels.js";
import { groupTables, matchList, qrCode } from "./views.js";

/** Edge of the QR code in pixels of its drawing; the style sheet sets its size on the screen. */
const QR_PX = 168;

let measureContext;
/** How many characters of the text of `el` show before its ellipsis: `Infinity` if it shows whole. */
function visibleChars(el) {
  if (!overflowsX(el)) return Infinity;
  measureContext ??= document.createElement("canvas").getContext("2d");
  const text = el.textContent;
  const style = getComputedStyle(el);
  measureContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  let chars = 0;
  while (
    chars < text.length &&
    measureContext.measureText(`${text.slice(0, chars + 1)}\u2026`).width <= el.clientWidth
  ) {
    chars++;
  }
  return chars;
}

const overflowsX = (el) => el.scrollWidth > el.clientWidth + 1;

/** How much of each team name in the ticker `node` shows. */
const tickerChars = (node) => [...node.querySelectorAll(".team")].map(visibleChars);

/**
 * Draws the live matches `matches` in the ticker `node`. Every name that shows too little of
 * itself gives way to its short name. All names are measured in the same layout first, because a
 * shorter name changes the width of the others.
 */
function fillTicker({ node, snapshot, matches, withField }) {
  fill(
    node,
    matches.map((match) => tickNode({ snapshot, match, withField })),
  );
  const teams = [...node.querySelectorAll(".team")];
  const texts = teams.map((team) =>
    tickerName({
      name: team.dataset.name,
      shortName: team.dataset.short,
      visibleChars: visibleChars(team),
    }),
  );
  teams.forEach((team, i) => {
    if (team.textContent !== texts[i]) team.textContent = texts[i];
  });
}

const PANELS = ["now", "tables", "plan"];
const panelNode = (kind) => slot(`panel-${kind}`);
const overflows = (node) => node.scrollHeight > node.clientHeight + 1;

/** One field: what runs, what comes next. A field without a live match says only that it rests. */
function laneNode(snapshot, lane, withField) {
  const matches = (list, empty) =>
    matchList(snapshot, list, emptyText(snapshot, empty, t.plan), { short: true, field: false });
  const running = lane.live !== null;
  return h(
    "section",
    { class: running ? "lane" : "lane lane-idle" },
    withField
      ? h("h3", { class: "lane-field", text: fieldLabel(t, fieldNounOf(snapshot), lane.field) })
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

/**
 * One live match as a line of the ticker: field (with several fields), names (may end in an
 * ellipsis), score.
 */
function tickNode({ snapshot, match, withField }) {
  const name = (side, participant) => {
    const text = participantName(snapshot, participant);
    const node = h("span", { class: `team ${side}`, title: text, text });
    node.dataset.name = text;
    node.dataset.short = participantName(snapshot, participant, true);
    return node;
  };
  return h(
    "li",
    { class: "tick", "data-match": match.id },
    withField
      ? h("span", {
          class: "tick-field",
          text: fieldShort(t, fieldNounOf(snapshot), match.field),
        })
      : null,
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
  /** Whether the hall names fields (lane headings, ticker): the tournament has several. */
  let namesFields = false;
  /** Which mark is on and how many there are, as drawn. */
  let progressDrawn = "";
  /** Ticker items per line when the ticker uses two lines, else 0. Set by `planTicker`. */
  let tickerCols = 0;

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

  /** Draws the marks. The mark of the panel on screen starts `elapsed` milliseconds in. */
  function drawProgress({ index, count, elapsed }) {
    progressDrawn = `${index}/${count}`;
    const bar = slot("progress");
    bar.style.setProperty("--panel-ms", `${PANEL_MS}ms`);
    bar.style.setProperty("--panel-elapsed", `${-elapsed}ms`);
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

  const setWrap = (node, columns) => {
    node.dataset.wrap = columns > 0 ? "on" : "off";
    node.style.setProperty("--tick-cols", String(Math.max(1, columns)));
  };

  /** The live matches that no lane of `shown` has on screen, in the footer. */
  function drawTicker(shown) {
    const node = slot("ticker");
    if (!node) return;
    const onScreen = shown.flatMap((lane) => (lane.live ? [lane.live] : []));
    setWrap(node, tickerCols);
    fillTicker({
      node,
      snapshot,
      matches: tickerMatches(snapshot.matches, onScreen),
      withField: namesFields,
    });
  }

  /**
   * Decides once per drawing whether the ticker uses two lines. It must hold every live match
   * then, so the answer is the same on every panel and the panels keep their height. One line
   * is enough when every name shows at least 10 characters, with short names where a team has one.
   */
  function planTicker() {
    const node = slot("ticker");
    if (!node) return;
    const matches = tickerMatches(snapshot.matches, []);
    setWrap(node, 0);
    fillTicker({ node, snapshot, matches, withField: namesFields });
    const fits = tickerFits({
      visibleChars: tickerChars(node),
      overflowing: [node, ...node.children].some(overflowsX),
    });
    tickerCols = tickerColumns({ liveCount: matches.length, fits });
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
      namesFields = hasSeveralFields(next.matches);
      body.dataset.fields = namesFields ? "several" : "one";
      drawLanes(lanes);
      planTicker();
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

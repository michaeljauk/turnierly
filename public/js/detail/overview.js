// The tournament overview, the page the organiser opens first: "Als Nächstes" with the next
// step (on the tournament day: the running and next matches, each one tap from its result
// entry), and every step as a line with its state. A step opens as a page of its own with a way
// back to the overview; there is no tab row. A late match shows its expected time, and a live
// match past its time a hint that leads to its Abpfiff.

import {
  countText,
  dateText,
  fmt,
  h,
  matchContext,
  participantName,
  scoreText,
  t,
} from "../core.js";
import { fieldLabel, fieldNounOf, hasSeveralFields } from "../fields.js";
import { kickOff, overdueText } from "../kick-off.js";
import { overdue } from "../overdue.js";
import { nextActions } from "./next-actions.js";
import { overviewCounts, setupChecklist } from "./overview-model.js";
import { stepLabel, stepLink } from "./parts.js";
import { DAY_STEPS, HOME } from "./structure.js";

/** @typedef {{ goTo: (step: string, match?: string) => void }} Navigation */

/** "1 Spiel", "4 Spiele". */
const matchesText = (n) =>
  countText({ n, one: t.detail.matchesCountOne, many: t.detail.matchesCount });

/** "0 von 1 Spiel gespielt", "2 von 4 Spielen gespielt". */
const playedText = ({ played, matches }) =>
  matches === 1
    ? fmt(t.detail.playedCountOne, { played })
    : fmt(t.detail.playedCount, { played, total: matches });

/** The short state of a step, next to its name. */
function stateText(step, counts, snap) {
  switch (step) {
    case "settings":
      return [dateText(snap.tournament.date), snap.tournament.venue].filter(Boolean).join(", ");
    case "teams":
      return countText({ n: counts.teams, one: t.detail.teamsCountOne, many: t.detail.teamsCount });
    case "groups":
      return countText({
        n: counts.groups,
        one: t.detail.groupsCountOne,
        many: t.detail.groupsCount,
      });
    case "schedule":
      return matchesText(counts.matches);
    case "finals":
      return counts.finalsMatches ? matchesText(counts.finalsMatches) : t.detail.optional;
    case "helpers":
      return fmt(t.detail.linksCount, { n: counts.helperLinks });
    case "results":
      return [playedText(counts), counts.live ? fmt(t.detail.liveCount, { n: counts.live }) : null]
        .filter(Boolean)
        .join(", ");
    case "decisions":
      return counts.openDecisions
        ? fmt(t.detail.decisionsOpen, { n: counts.openDecisions })
        : t.detail.nothingOpen;
    case "publish":
      return counts.isPublic ? t.detail.publicState : t.detail.draftState;
    default:
      return t.detail.auditHint;
  }
}

/**
 * @param {Navigation} nav
 * @param {{ step: string, counts: ReturnType<typeof overviewCounts>, snap: any, done?: boolean }} line
 */
function overviewLine(nav, { step, counts, snap, done }) {
  return h(
    "li",
    { class: done === undefined ? "overview-line" : `overview-line ${done ? "done" : "open"}` },
    done === undefined
      ? null
      : h("span", { class: "mark", "aria-label": done ? t.detail.done : t.detail.open }),
    stepLink(nav, { step, place: "line", label: stepLabel(step) }),
    h("span", { class: "hint", text: stateText(step, counts, snap) }),
  );
}

/** The parts of a match row of the tournament day: when, who, score, and the closing part. */
function matchParts(snap, match, { live, closing }) {
  const field = hasSeveralFields(snap.matches)
    ? fieldLabel(t, fieldNounOf(snap), match.field)
    : null;
  return [
    h(
      "span",
      { class: "next-when" },
      live
        ? h("span", { class: "live-badge", text: t.plan.statusLive })
        : h("span", { class: "next-time" }, kickOff(match)),
      field ? h("span", { text: field }) : null,
    ),
    h(
      "span",
      { class: "next-teams" },
      h("span", { text: participantName(snap, match.home) }),
      h("strong", { class: "next-score", text: live ? scoreText(match) : t.detail.versus }),
      h("span", { text: participantName(snap, match.away) }),
    ),
    h("span", {
      class: "next-meta",
      text: `${fmt(t.common.matchNumber, { n: match.number })} · ${matchContext(snap, match)}`,
    }),
    closing,
  ];
}

/** One match of the tournament day as a link to its result entry. */
function matchLink(nav, snap, match, live) {
  return stepLink(nav, {
    step: "results",
    match: match.id,
    place: "match",
    className: `next-match${live ? " live" : ""}`,
    content: matchParts(snap, match, {
      live,
      closing: h("span", { class: "next-go", text: t.detail.enterResult }),
    }),
  });
}

/** A match whose teams are not decided yet: it names what it waits for and opens nothing. */
function waitingRow(snap, match) {
  return h(
    "div",
    { class: "next-waiting" },
    matchParts(snap, match, {
      live: false,
      closing: h("span", { class: "next-go", text: t.detail.waitingForTeams }),
    }),
  );
}

/** A match that follows a running match on its field: it names its place in line and opens nothing. */
function queuedRow(snap, match) {
  return h(
    "div",
    { class: "next-queued" },
    matchParts(snap, match, {
      live: false,
      closing: h("span", { class: "next-go", text: t.detail.queued }),
    }),
  );
}

/** The step that a draft tournament still needs, next to the matches of the day. */
function stepRow(nav, step) {
  return stepLink(nav, {
    step,
    place: "next",
    className: "next-match next-step",
    content: [
      h("span", { class: "next-problem", text: t.detail.nextText[step] }),
      h("span", { class: "next-go", text: t.detail.nextAction[step] }),
    ],
  });
}

/**
 * "Spiel 7 läuft seit 25 Min. Abpfiff vergessen?" under a live match past its time (`overdue`).
 * It opens the match's result entry, where Abpfiff is, with the checks Abpfiff needs.
 */
function overdueRow(nav, snap, match, late) {
  return stepLink(nav, {
    step: "results",
    match: match.id,
    place: "overdue",
    className: `next-overdue ${late.level}`,
    content: [
      h("span", { class: "next-problem", text: overdueText(snap, match, late) }),
      h("span", { class: "next-go", text: t.detail.goToFinish }),
    ],
  });
}

/** The rows of an action: a live match past its time gets its hint below it. */
function dayRows(nav, snap, action, now) {
  const row = h("li", {}, dayRow(nav, snap, action));
  const late =
    action.kind === "match" && action.live
      ? overdue({ match: action.match, stages: snap.stages, now })
      : null;
  return late ? [row, h("li", {}, overdueRow(nav, snap, action.match, late))] : row;
}

/** One row of the tournament day list for an action of `nextActions`. */
function dayRow(nav, snap, action) {
  switch (action.kind) {
    case "match":
      return matchLink(nav, snap, action.match, action.live);
    case "waiting":
      return waitingRow(snap, action.match);
    case "queued":
      return queuedRow(snap, action.match);
    case "step":
      return stepRow(nav, action.step);
    default:
      return stepLink(nav, {
        step: action.step,
        place: `decision-${action.group.id}`,
        className: "next-decision",
        content: [
          h("span", {
            class: "next-problem",
            text: fmt(
              action.decider === "lots" ? t.detail.decisionLots : t.detail.decisionShootout,
              { group: action.group.name },
            ),
          }),
          h("span", { class: "next-go", text: t.detail.decide }),
        ],
      });
  }
}

/** "Als Nächstes": the parts of the section for the actions of `nextActions`. */
function nextParts(snap, nav, now) {
  const actions = nextActions(snap);
  const [first] = actions;
  if (first.kind === "step") {
    return [
      h("p", { text: t.detail.nextText[first.step] }),
      stepLink(nav, {
        step: first.step,
        place: "next",
        label: t.detail.nextAction[first.step],
        className: "button",
      }),
    ];
  }
  if (first.kind === "done") {
    return [
      h("p", { text: t.detail.allPlayed }),
      stepLink(nav, {
        step: "results",
        place: "next",
        label: t.detail.seeResults,
        className: "button",
      }),
    ];
  }
  return [
    h("p", { text: t.detail.nextText.results }),
    h(
      "ul",
      { class: "next-list" },
      actions.map((action) => dayRows(nav, snap, action, now)),
    ),
    stepLink(nav, {
      step: "results",
      place: "all",
      label: t.detail.nextAction.results,
      className: "next-all",
    }),
  ];
}

/**
 * The overview of a snapshot. `snap` carries the expected times for `now`, the wall-clock time of
 * the tournament (forecast.js).
 *
 * @param {any} snap
 * @param {Navigation} nav
 * @param {string | null} now
 */
export function renderOverview(snap, nav, now) {
  const counts = overviewCounts(snap);
  return h(
    "div",
    { class: "overview" },
    h(
      "section",
      { class: "overview-next", "aria-labelledby": "overview-next" },
      h("h2", { id: "overview-next", text: t.detail.nextTitle }),
      nextParts(snap, nav, now),
    ),
    h(
      "section",
      { class: "overview-part", "aria-labelledby": "overview-setup" },
      h("h2", { id: "overview-setup", text: t.detail.setup }),
      h(
        "ol",
        { class: "overview-list" },
        setupChecklist(counts).map(({ step, done }) =>
          overviewLine(nav, { step, counts, snap, done }),
        ),
      ),
    ),
    h(
      "section",
      { class: "overview-part", "aria-labelledby": "overview-day" },
      h("h2", { id: "overview-day", text: t.detail.day }),
      h(
        "ul",
        { class: "overview-list" },
        DAY_STEPS.map((step) => overviewLine(nav, { step, counts, snap })),
      ),
    ),
  );
}

/**
 * The way back above a step: a link to the overview. Nothing on the overview itself.
 *
 * @param {string} step
 * @param {Navigation} nav
 */
export function overviewBack(step, nav) {
  return step === HOME
    ? null
    : h(
        "p",
        { class: "crumbs overview-back" },
        stepLink(nav, { step: HOME, label: t.detail.backToOverview }),
      );
}

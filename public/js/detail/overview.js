// The tournament overview, the page the organiser opens first: the state, one next step as the
// main action, and every step as a line with its state. A step opens as a page of its own with
// a way back to the overview; there is no tab row.

import { dateText, fmt, h, t } from "../core.js";
import { overviewCounts, nextStep, setupChecklist } from "./overview-model.js";
import { stepLabel, stepLink } from "./parts.js";
import { DAY_STEPS, HOME } from "./structure.js";

/** @typedef {{ goTo: (step: string) => void }} Navigation */

/** The short state of a step, next to its name. */
function stateText(step, counts, snap) {
  switch (step) {
    case "settings":
      return [dateText(snap.tournament.date), snap.tournament.venue].filter(Boolean).join(", ");
    case "teams":
      return fmt(t.detail.teamsCount, { n: counts.teams });
    case "groups":
      return fmt(t.detail.groupsCount, { n: counts.groups });
    case "schedule":
      return fmt(t.detail.matchesCount, { n: counts.matches });
    case "finals":
      return counts.finalsMatches
        ? fmt(t.detail.matchesCount, { n: counts.finalsMatches })
        : t.detail.optional;
    case "helpers":
      return fmt(t.detail.linksCount, { n: counts.helperLinks });
    case "results":
      return [
        fmt(t.detail.playedCount, { played: counts.played, total: counts.matches }),
        counts.live ? fmt(t.detail.liveCount, { n: counts.live }) : null,
      ]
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
    stepLink(nav, { step, label: stepLabel(step) }),
    h("span", { class: "hint", text: stateText(step, counts, snap) }),
  );
}

/**
 * The overview of a snapshot.
 *
 * @param {any} snap
 * @param {Navigation} nav
 */
export function renderOverview(snap, nav) {
  const counts = overviewCounts(snap);
  const next = nextStep(counts);
  return h(
    "div",
    { class: "overview" },
    h(
      "section",
      { class: "overview-next", "aria-labelledby": "overview-next" },
      h("h2", { id: "overview-next", text: t.detail.nextTitle }),
      h("p", { text: t.detail.nextText[next] }),
      stepLink(nav, { step: next, label: t.detail.nextAction[next], className: "button" }),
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

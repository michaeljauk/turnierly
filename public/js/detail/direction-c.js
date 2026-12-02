// Direction c, "Übersicht zuerst": the page opens on a tournament overview with the state, one
// next step as the main action, and every step as a line with its state. A step opens as a page
// of its own with a way back to the overview; there is no tab row.

import { dateText, fill, fmt, h, slot, t } from "../core.js";
import { overviewCounts, nextStep, setupChecklist } from "./overview-model.js";
import { stepLink } from "./polish.js";
import { DAY_STEPS, HOME } from "./structure.js";

/**
 * @param {import("./directions.js").Layout} base
 * @param {import("./directions.js").PageHooks} hooks
 * @returns {import("./directions.js").Layout}
 */
export function overviewDirection(base, hooks) {
  /** The short state of a step, next to its name. */
  const stateText = (step, counts, snap) => {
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
  };

  const line = (step, counts, snap, done) =>
    h(
      "li",
      { class: done === undefined ? "overview-line" : `overview-line ${done ? "done" : "open"}` },
      done === undefined
        ? null
        : h("span", { class: "mark", "aria-label": done ? t.detail.done : t.detail.open }),
      stepLink(hooks, { step, label: base.stepLabel(step) }),
      h("span", { class: "hint", text: stateText(step, counts, snap) }),
    );

  const renderHome = () => {
    const snap = hooks.getSnap();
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
        stepLink(hooks, { step: next, label: t.detail.nextAction[next], className: "button" }),
      ),
      h(
        "section",
        { class: "overview-part", "aria-labelledby": "overview-setup" },
        h("h2", { id: "overview-setup", text: t.detail.setup }),
        h(
          "ol",
          { class: "overview-list" },
          setupChecklist(counts).map(({ step, done }) => line(step, counts, snap, done)),
        ),
      ),
      h(
        "section",
        { class: "overview-part", "aria-labelledby": "overview-day" },
        h("h2", { id: "overview-day", text: t.detail.day }),
        h(
          "ul",
          { class: "overview-list" },
          DAY_STEPS.map((step) => line(step, counts, snap, undefined)),
        ),
      ),
    );
  };

  return {
    ...base,
    renderers: { [HOME]: renderHome },
    afterRender: (step) =>
      fill(
        slot("detail-nav"),
        step === HOME
          ? null
          : h(
              "p",
              { class: "crumbs overview-back" },
              stepLink(hooks, { step: HOME, label: t.detail.backToOverview }),
            ),
      ),
  };
}

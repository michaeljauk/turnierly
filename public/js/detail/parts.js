// Parts of the organiser page for one tournament: one status badge (the tournament state, not
// the connection), the settings in two columns, a calm row per tie-break criterion with one menu
// instead of three buttons, and links that open a step inside the page.

import { fmt, h, t } from "../core.js";
import { stepHref } from "./structure.js";

/**
 * The state of the tournament as one badge: "Entwurf, noch nicht öffentlich" or "Öffentlich".
 * The connection has its own place at the right of the header.
 *
 * @param {{ visibility: string }} snap
 */
export function statusBadge(snap) {
  const isPublic = snap.visibility === "public";
  return h("span", {
    class: `badge ${isPublic ? "public" : "draft"}`,
    text: isPublic ? t.detail.publicState : t.detail.draftState,
  });
}

/** The connection while the page is in sync: the page is connected, not "live" to the public. */
export const connectionLabels = () => ({ online: t.detail.connected });

/**
 * One tie-break criterion: grip, rank, name and a menu with the moves and "Entfernen". Drag and
 * drop stays on the row.
 *
 * @param {{
 *   name: string, rank: number, id: string, first: boolean, last: boolean, canRemove: boolean,
 *   onMove: (delta: -1 | 1) => void, onRemove: () => void,
 * }} row
 */
export function criterionRow({ name, rank, id, first, last, canRemove, onMove, onRemove }) {
  const menu = h("details", { class: "row-menu" });
  const entry = (label, run) =>
    h("button", {
      type: "button",
      class: "row-menu-item",
      text: label,
      onClick: () => {
        menu.removeAttribute("open");
        run();
      },
    });
  // Only what the row can do: the first row has no "Nach oben", a lone criterion no menu.
  const entries = [
    first ? null : entry(t.detail.moveUp, () => onMove(-1)),
    last ? null : entry(t.detail.moveDown, () => onMove(1)),
    canRemove ? entry(t.common.remove, onRemove) : null,
  ].filter(Boolean);
  menu.append(
    h("summary", {
      class: "icon-button row-menu-button",
      "aria-label": fmt(t.detail.actionsFor, { name }),
      title: fmt(t.detail.actionsFor, { name }),
      text: "⋯",
    }),
    h("div", { class: "row-menu-list" }, entries),
  );
  return h(
    "li",
    { class: "sortable calm", "data-criterion": id },
    h("span", { class: "handle", "aria-hidden": "true", text: "⋮⋮" }),
    h("span", { class: "criterion-rank", text: `${rank}.` }),
    h("span", { class: "grow", text: name }),
    entries.length > 0 ? menu : null,
  );
}

/**
 * The settings form in two columns: the tournament on the left, the scoring on the right, the
 * rarely changed rest folded away below. One column on a phone.
 *
 * @param {Record<string, any>} parts The fields renderSettings made.
 */
export function arrangeSettings(parts) {
  return [
    parts.title,
    h(
      "div",
      { class: "settings-columns" },
      h(
        "section",
        { class: "settings-column", "aria-label": t.detail.tournament },
        h("h3", { text: t.detail.tournament }),
        parts.name,
        h("div", { class: "pair" }, parts.date, parts.time),
        parts.venue(t.detail.venueOptional, t.detail.venuePlaceholder),
      ),
      h(
        "section",
        { class: "settings-column", "aria-label": t.detail.scoring },
        h("h3", { text: t.settings.points }),
        h("div", { class: "points-row" }, parts.points),
        h("h3", { text: t.detail.tiebreak }),
        h("p", { class: "hint", text: t.settings.tiebreakHint }),
        parts.tiebreak,
      ),
    ),
    h(
      "details",
      { class: "advanced" },
      h("summary", { text: t.detail.more }),
      h("p", { class: "hint", text: t.detail.moreHint }),
      parts.timezone,
      h("h3", { text: t.settings.fieldNounTitle }),
      parts.fieldNoun,
      h("h3", { text: t.settings.sponsor }),
      parts.sponsor,
      parts.hideRanking,
      parts.showExpectedTimes,
    ),
    h("div", { class: "form-actions" }, parts.save),
  ];
}

/**
 * A link to a step that opens it inside the page; with `match`, the step opens on that match. A
 * modified click (new tab) keeps the browser's own behaviour. The link shows `label`, or
 * `content` for a richer link. `place` names the spot of the link on the page, so that two links
 * to the same step and match stay apart when the page is drawn again.
 *
 * @param {{ goTo: (step: string, match?: string) => void }} ctx
 * @param {{
 *   step: string, match?: string, place?: string, label?: string, content?: unknown[],
 *   className?: string,
 * }} link
 */
export function stepLink(ctx, { step, match, place, label, content = [], className }) {
  return h(
    "a",
    {
      href: stepHref(location, step, match),
      class: className,
      "data-step": step,
      "data-match": match,
      "data-place": place,
      text: label,
      onClick: (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        ctx.goTo(step, match);
      },
    },
    content,
  );
}

/** The label of a step, as the overview and the step heading name it. */
export const stepLabel = (step) => t.steps[step];

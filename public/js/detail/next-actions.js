// What "Als Nächstes" on the overview offers. Before the tournament day it is the one next step
// of the setup. On the day it leads with the work at the field: open decisions, the running
// matches and the next ones, each opening its own result entry. Pure, so that a test can run it
// without a page.

import { fieldFree } from "../helper-view.js";
import { nextStep, overviewCounts } from "./overview-model.js";

/**
 * @typedef {{ id: string, number: number, field: number, scheduledAt: string, status: string }} DayMatch
 * @typedef {{ id: string, name: string, table: { rows: { needsDecider?: string | null }[] } }} DayGroup
 * @typedef {Omit<import("./overview-model.js").OverviewSnapshot, "groups"> & {
 *   matches: DayMatch[], groups: DayGroup[],
 * }} DaySnapshot
 * @typedef {{ kind: "step", step: string }
 *   | { kind: "decision", step: "decisions", group: DayGroup, decider: string }
 *   | { kind: "match", step: "results", match: DayMatch, live: boolean }
 *   | { kind: "done", step: "results" }} NextAction
 */

/** @type {(a: DayMatch, b: DayMatch) => number} */
const byKickOff = (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.number - b.number;

/**
 * The actions "Als Nächstes" shows, in order. On the tournament day: every open decision, then
 * the running matches, then the first upcoming match of each field without a running match
 * (a field plays one match at a time; a match whose time has passed stays offered until it
 * starts). A match action opens the result entry of that match. When every match is played and nothing is open,
 * one action leads to the results.
 *
 * @param {DaySnapshot} snap
 * @returns {NextAction[]}
 */
export function nextActions(snap) {
  const step = nextStep(overviewCounts(snap));
  if (step !== "results") return [{ kind: "step", step }];
  const decisions = snap.groups.flatMap((group) => {
    const decider = group.table.rows.find((row) => row.needsDecider)?.needsDecider;
    return decider
      ? [/** @type {const} */ ({ kind: "decision", step: "decisions", group, decider })]
      : [];
  });
  const matches = [...snap.matches].sort(byKickOff);
  const live = matches.filter((m) => m.status === "live");
  const fields = [...new Set(matches.map((m) => m.field))].filter((field) =>
    fieldFree(matches, field),
  );
  const upcoming = fields
    .flatMap((field) => matches.find((m) => m.field === field && m.status === "scheduled") ?? [])
    .sort(byKickOff);
  const matchActions = [...live, ...upcoming].map(
    (match) =>
      /** @type {const} */ ({
        kind: "match",
        step: "results",
        match,
        live: match.status === "live",
      }),
  );
  /** @type {NextAction[]} */
  const actions = [...decisions, ...matchActions];
  return actions.length > 0 ? actions : [{ kind: "done", step: "results" }];
}

// What "Als Nächstes" on the overview offers. Before the tournament day it is the one next step
// of the setup. On the day it leads with the work at the field: open decisions, the running
// matches and the next ones, each opening its own result entry; behind a running match the
// matches that follow on its field are listed as well, without a link. The day starts when the results
// step is next, or when a match is running or played, also while the tournament is a draft. Pure,
// so that a test can run it without a page.

import { fieldFree } from "../field-free.js";
import { nextStep, overviewCounts } from "./overview-model.js";

/**
 * @typedef {{ kind: string }} Participant
 * @typedef {{
 *   id: string, number: number, field: number, scheduledAt: string, status: string,
 *   home: Participant, away: Participant,
 * }} DayMatch
 * @typedef {{ id: string, name: string, table: { rows: { needsDecider?: string | null }[] } }} DayGroup
 * @typedef {Omit<import("./overview-model.js").OverviewSnapshot, "groups"> & {
 *   matches: DayMatch[], groups: DayGroup[],
 * }} DaySnapshot
 * @typedef {{ kind: "step", step: string }
 *   | { kind: "decision", step: "decisions", group: DayGroup, decider: string }
 *   | { kind: "match", step: "results", match: DayMatch, live: boolean }
 *   | { kind: "waiting", step: "results", match: DayMatch }
 *   | { kind: "queued", step: "results", match: DayMatch }
 *   | { kind: "done", step: "results" }} NextAction
 */

/** How many matches of a field are listed behind its running match. */
const QUEUED_PER_FIELD = 2;

/** @type {(a: DayMatch, b: DayMatch) => number} */
const byKickOff = (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.number - b.number;

/**
 * The matches that follow on a field, in kick-off order.
 *
 * @param {DayMatch[]} matches sorted by kick-off
 * @param {number} field
 */
const queueOf = (matches, field) =>
  matches.filter((m) => m.field === field && m.status === "scheduled").slice(0, QUEUED_PER_FIELD);

/**
 * True when both sides of the match are teams: only then can it start.
 *
 * @param {DayMatch} match
 */
const teamsKnown = (match) => match.home.kind === "team" && match.away.kind === "team";

/**
 * The actions "Als Nächstes" shows, in order. On the tournament day: every open decision, then
 * the running matches, each followed by the next matches of its field (queued actions: they
 * open nothing, because a match starts only at kick-off), then the first upcoming match of each
 * field without a running match (a field plays one match at a time; a match whose time has
 * passed stays offered until it starts). A match action opens the result entry of that match.
 * An upcoming match whose teams are not decided yet is a waiting action: it holds its field
 * and opens nothing. A tournament that is still a draft gets the step that publishes it as one
 * more action after these. When every match is played and nothing is open, one action leads to
 * the results.
 *
 * @param {DaySnapshot} snap
 * @returns {NextAction[]}
 */
export function nextActions(snap) {
  const counts = overviewCounts(snap);
  const step = nextStep(counts);
  if (step !== "results" && counts.live + counts.played === 0) return [{ kind: "step", step }];
  const decisions = snap.groups.flatMap((group) => {
    const decider = group.table.rows.find((row) => row.needsDecider)?.needsDecider;
    return decider
      ? [/** @type {const} */ ({ kind: "decision", step: "decisions", group, decider })]
      : [];
  });
  const matches = [...snap.matches].sort(byKickOff);
  const live = matches.filter((m) => m.status === "live");
  const running = live.flatMap((match, i) => {
    const firstOnField = live.findIndex((other) => other.field === match.field) === i;
    const queued = firstOnField ? queueOf(matches, match.field) : [];
    return [
      /** @type {const} */ ({ kind: "match", step: "results", match, live: true }),
      ...queued.map(
        (next) => /** @type {const} */ ({ kind: "queued", step: "results", match: next }),
      ),
    ];
  });
  const fields = [...new Set(matches.map((m) => m.field))].filter((field) =>
    fieldFree(matches, field),
  );
  const upcoming = fields
    .flatMap((field) => matches.find((m) => m.field === field && m.status === "scheduled") ?? [])
    .sort(byKickOff);
  const upcomingActions = upcoming.map((match) =>
    teamsKnown(match)
      ? /** @type {const} */ ({ kind: "match", step: "results", match, live: false })
      : /** @type {const} */ ({ kind: "waiting", step: "results", match }),
  );
  /** @type {NextAction[]} */
  const actions = [...decisions, ...running, ...upcomingActions];
  if (actions.length === 0) return [{ kind: "done", step: "results" }];
  return counts.isPublic ? actions : [...actions, { kind: "step", step: "publish" }];
}

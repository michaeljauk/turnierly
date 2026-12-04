// What "Als Nächstes" on the overview offers. Before the tournament day it is the one next step
// of the setup. On the day it leads with the work at the field: open decisions, the running
// matches and the next ones, each opening its own result entry; behind each of these the
// matches that follow on its field are listed as well, without a link. The day starts when the results
// step is next, or when a match is running or played, also while the tournament is a draft. Pure,
// so that a test can run it without a page.

import { fieldFree, planFields } from "../fields.js";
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

/** How many matches are listed behind the match of a field, with one or two fields. */
const QUEUED_PER_FEW_FIELDS = 2;

/** How many matches are listed behind the match of a field, with many fields. */
const QUEUED_PER_MANY_FIELDS = 1;

/** From this many fields on, the list stays short: one match behind each field. */
const MANY_FIELDS = 3;

/** @type {(a: DayMatch, b: DayMatch) => number} */
const byKickOff = (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.number - b.number;

/**
 * How many matches are listed behind the match of a field. The fields are counted on all matches
 * of the tournament, as every field label does (`hasSeveralFields`), so a field that has no
 * match left still counts.
 *
 * @param {DayMatch[]} matches
 */
const queuedPerField = (matches) =>
  planFields({ matches }).length >= MANY_FIELDS ? QUEUED_PER_MANY_FIELDS : QUEUED_PER_FEW_FIELDS;

/**
 * The matches of a field that have not started, in kick-off order.
 *
 * @param {DayMatch[]} matches sorted by kick-off
 * @param {number} field
 */
const scheduledOn = (matches, field) =>
  matches.filter((m) => m.field === field && m.status === "scheduled");

/**
 * @param {DayMatch[]} followers
 * @param {number} limit
 */
const queuedActions = (followers, limit) =>
  followers
    .slice(0, limit)
    .map((match) => /** @type {const} */ ({ kind: "queued", step: "results", match }));

/**
 * True when both sides of the match are teams: only then can it start.
 *
 * @param {DayMatch} match
 */
const teamsKnown = (match) => match.home.kind === "team" && match.away.kind === "team";

/**
 * The actions "Als Nächstes" shows, in order. On the tournament day: every open decision, then
 * the running matches, then the first upcoming match of each field without a running match
 * (a field plays one match at a time; a match whose time has passed stays offered until it
 * starts). Each of these is followed by the next matches of its field (queued actions: they
 * open nothing, because a match starts only at kick-off): two with one or two fields, one with
 * three or more. A match action opens the result entry of that match. An upcoming match whose
 * teams are not decided yet is a waiting action: it holds its field and opens nothing, and its
 * queue follows it. A tournament that is still a draft gets the step that publishes it as one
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
  const queuedLimit = queuedPerField(matches);
  const live = matches.filter((m) => m.status === "live");
  const running = live.flatMap((match, i) => {
    const firstOnField = live.findIndex((other) => other.field === match.field) === i;
    const queued = firstOnField
      ? queuedActions(scheduledOn(matches, match.field), queuedLimit)
      : [];
    return [
      /** @type {const} */ ({ kind: "match", step: "results", match, live: true }),
      ...queued,
    ];
  });
  const fields = [...new Set(matches.map((m) => m.field))].filter((field) =>
    fieldFree(matches, field),
  );
  const upcoming = fields
    .flatMap((field) => {
      const [first, ...followers] = scheduledOn(matches, field);
      return first ? [{ first, followers }] : [];
    })
    .sort((a, b) => byKickOff(a.first, b.first));
  const upcomingActions = upcoming.flatMap(({ first, followers }) => [
    teamsKnown(first)
      ? /** @type {const} */ ({ kind: "match", step: "results", match: first, live: false })
      : /** @type {const} */ ({ kind: "waiting", step: "results", match: first }),
    ...queuedActions(followers, queuedLimit),
  ]);
  /** @type {NextAction[]} */
  const actions = [...decisions, ...running, ...upcomingActions];
  if (actions.length === 0) return [{ kind: "done", step: "results" }];
  return counts.isPublic ? actions : [...actions, { kind: "step", step: "publish" }];
}

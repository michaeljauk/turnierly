// How a kick-off reads on the pages: the planned time, and "voraussichtlich 10:20" next to it
// while the match is late; the line "ca. 15 Min. hinter dem Plan"; the hint on a live match that
// runs past its time. The times come from expected-times.js, the stages from overdue.js.

import { fmt, h, t, timeOf } from "./core.js";
import { minutesBehind } from "./expected-times.js";
import { fieldLabel, fieldNounOf, hasSeveralFields } from "./fields.js";

/**
 * "voraussichtlich 10:20", or "ab 12:30" for a time that waits for a match that has not started.
 * Null while the match shows its planned time: on time, running, over, or expected times off.
 *
 * @param {{ scheduledAt: string, expectedAt?: string | null, expectedNotBefore?: boolean }} match
 * @returns {string | null}
 */
export function expectedText(match) {
  if (!match.expectedAt || match.expectedAt === match.scheduledAt) return null;
  const template = match.expectedNotBefore ? t.plan.expectedFrom : t.plan.expectedAt;
  return fmt(template, { time: timeOf(match.expectedAt) });
}

/**
 * The kick-off of a match: the planned time, and the expected one after it while the match is
 * late. The planned time stays, smaller (style sheet `.planned`). `planOnly` (print) shows the
 * plan alone.
 *
 * @param {{ scheduledAt: string, expectedAt?: string | null, expectedNotBefore?: boolean }} match
 * @param {{ planOnly?: boolean }} [options]
 */
export function kickOff(match, options = {}) {
  const expected = options.planOnly ? null : expectedText(match);
  const planned = timeOf(match.scheduledAt);
  if (!expected) return planned;
  return [
    h("span", { class: "planned", text: planned }),
    " ",
    h("span", { class: "expected", text: expected }),
  ];
}

/** "ca. 15 Min. hinter dem Plan", or null while the tournament keeps its plan. */
export function behindText(snapshot) {
  const minutes = minutesBehind(snapshot);
  return minutes === 0 ? null : fmt(t.plan.behindPlan, { n: minutes });
}

/**
 * Shows `behindText` in `[data-slot="behind"]` of the page header, or hides it.
 *
 * @param {object} snapshot
 */
export function renderBehind(snapshot) {
  const node = document.querySelector('[data-slot="behind"]');
  if (!node) return;
  const text = behindText(snapshot);
  node.hidden = text === null;
  node.textContent = text ?? "";
}

/**
 * "Spiel 7 läuft seit 25 Min. Abpfiff vergessen?" for a live match past its time (`overdue`).
 * With several fields it names the field, with the word of the tournament.
 *
 * @param {{ matches: { field: number }[], tournament?: { fieldNoun?: string } }} snapshot
 * @param {{ number: number, field: number }} match
 * @param {{ level: "soft" | "clear", minutes: number }} late
 */
export function overdueText(snapshot, match, late) {
  const name = hasSeveralFields(snapshot.matches)
    ? fmt(t.common.matchOnField, {
        n: match.number,
        field: fieldLabel(t, fieldNounOf(snapshot), match.field),
      })
    : fmt(t.common.matchNumber, { n: match.number });
  const template = late.level === "clear" ? t.common.overdueClear : t.common.overdueSoft;
  return fmt(template, { match: name, minutes: late.minutes });
}

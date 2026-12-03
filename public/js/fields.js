// The playing areas of a tournament and when a page names them. Every page takes the rules from
// here, and the room imports them too. Pure: no page, no DOM.

/**
 * True when the matches use more than one field. Judged on all matches of the tournament, so the
 * labels do not come and go with a filter. This is the one rule for every field label: the chip,
 * the field in a match line, the field column, the ticker prefix and the lane headings of the TV.
 * A tournament whose second field has no match yet counts as one field.
 *
 * @param {{ field: number }[]} matches
 */
export const hasSeveralFields = (matches) => new Set(matches.map((m) => m.field)).size > 1;

/**
 * The fields of the plan, in order.
 *
 * @param {{ matches: { field: number }[] }} snapshot
 * @returns {number[]}
 */
export function planFields(snapshot) {
  return [...new Set(snapshot.matches.map((m) => m.field))].sort((a, b) => a - b);
}

/**
 * True when no match runs on the field. One field plays one match at a time, so only a free field
 * offers Anpfiff, on the helper page and in the organiser overview.
 *
 * @param {{ field: number, status: string }[]} matches
 * @param {number} field
 * @returns {boolean}
 */
export function fieldFree(matches, field) {
  return !matches.some((m) => m.field === field && m.status === "live");
}

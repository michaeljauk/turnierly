// The field chip of a schedule row, and the rule for every field label. A phone shows a match as a stacked row without the field
// column, so two matches at the same time would look like a clash. The chip names the field, but
// only for a tournament with more than one field: with one field it says nothing.

/**
 * True when the matches use more than one field. Judged on all matches of the tournament, so the
 * chips do not come and go with a filter. This is the one rule for every field label: the chip,
 * the field in a match line, the field column, the ticker prefix and the lane headings of the TV.
 * A tournament whose second field has no match yet counts as one field.
 * @param {{ field: number }[]} matches
 */
export const hasSeveralFields = (matches) => new Set(matches.map((m) => m.field)).size > 1;

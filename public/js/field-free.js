// Whether a field is free. The helper page and the organiser overview share this rule: one field
// plays one match at a time, so only a field without a running match offers Anpfiff.

/**
 * True when no match runs on the field.
 *
 * @param {{ field: number, status: string }[]} matches
 * @param {number} field
 * @returns {boolean}
 */
export function fieldFree(matches, field) {
  return !matches.some((m) => m.field === field && m.status === "live");
}

// Types of fields.js for the server and the tests.

/** True when the matches use more than one field. */
export function hasSeveralFields(matches: readonly { field: unknown }[]): boolean;

/** The fields of the plan, in order. */
export function planFields(snapshot: { matches: readonly { field: number }[] }): number[];

/** True when no match runs on the field. */
export function fieldFree(
  matches: readonly { field: number; status: string }[],
  field: number,
): boolean;

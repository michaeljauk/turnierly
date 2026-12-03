// Types of fields.js for the server and the tests.

/** The words a tournament can choose for its playing areas. */
export const FIELD_NOUNS: readonly ["field", "table", "court"];
export type FieldNoun = (typeof FIELD_NOUNS)[number];

/** The word of a tournament that chose none. */
export const DEFAULT_FIELD_NOUN: "field";

/** The word of a snapshot; "field" when it has none or an unknown one. */
export function fieldNounOf(
  snapshot: { tournament?: { fieldNoun?: string } } | null | undefined,
): FieldNoun;

/** True when the matches use more than one field. */
export function hasSeveralFields(matches: readonly { field: unknown }[]): boolean;

/** The fields of the plan, in order. */
export function planFields(snapshot: { matches: readonly { field: number }[] }): number[];

/** True when no match runs on the field. */
export function fieldFree(
  matches: readonly { field: number; status: string }[],
  field: number,
): boolean;

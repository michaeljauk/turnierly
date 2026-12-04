// The text a person reads when the server refused a request. Pure, so that a test can run it
// without a page.

import { DEFAULT_FIELD_NOUN, nounSlots } from "./fields.js";

/**
 * The text with the tournament's word for a field in its `{noun}` and `{nouns}` slots.
 *
 * @param {string} text
 * @param {object} ui
 * @param {string} noun
 */
const withNoun = (text, ui, noun) =>
  /\{nouns?\}/.test(text)
    ? text.replace(/\{(nouns?)\}/g, (_, slot) => nounSlots(ui, noun)[slot])
    : text;

/**
 * The sentence for a refused request: the catalog text of its code and, for a refused change,
 * the texts of its issues. The server's `message` and the issues' messages are developer text
 * with internal ids and never reach the page. An unknown code gets the generic sentence.
 *
 * @param {{ code?: string, issues?: { code: string, subject?: string }[] } | null | undefined} body
 * @param {{ errors: Record<string, string>, issueTexts: Record<string, string>, common: { errorGeneric: string } }} ui
 * @param {(subject: string) => string | null} [label] Readable name of an issue subject, e.g. a team name.
 * @param {string} [noun] What the tournament calls a field (`fieldNounOf`).
 * @returns {string}
 */
export function errorMessage(body, ui, label = () => null, noun = DEFAULT_FIELD_NOUN) {
  const code = body?.code;
  const head =
    (code && Object.hasOwn(ui.errors, code) && ui.errors[code]) || ui.common.errorGeneric;
  return [withNoun(head, ui, noun), ...issueLines(body?.issues ?? [], ui, label, noun)].join(" ");
}

/**
 * The list items for a set of issues: one per line of `issueLines` (with the severity of its
 * issue) and, when an issue has no text in the catalog (a newer server), one last item with the
 * generic sentence, so that no issue disappears.
 *
 * @param {{ code: string, severity: string, subject?: string }[]} issues
 * @param {{ issueTexts: Record<string, string>, issues: { unknown: string } }} ui
 * @param {(subject: string) => string | null} [label]
 * @param {string} [noun] What the tournament calls a field.
 * @returns {{ severity: string, line: string }[]}
 */
export function issueItems(issues, ui, label = () => null, noun = DEFAULT_FIELD_NOUN) {
  const known = issues.flatMap((issue) =>
    issueLines([issue], ui, label, noun).map((line) => ({
      severity: issue.severity,
      line,
    })),
  );
  const unknown = issues.find((issue) => !Object.hasOwn(ui.issueTexts, issue.code));
  return unknown ? [...known, { severity: unknown.severity, line: ui.issues.unknown }] : known;
}

/**
 * One line per issue, without repeats: the catalog text of its code and, when the subject has a
 * readable name, that name. Issues of an unknown code are left out.
 *
 * @param {{ code: string, subject?: string }[]} issues
 * @param {{ issueTexts: Record<string, string> }} ui
 * @param {(subject: string) => string | null} [label]
 * @param {string} [noun] What the tournament calls a field.
 * @returns {string[]}
 */
export function issueLines(issues, ui, label = () => null, noun = DEFAULT_FIELD_NOUN) {
  const lines = new Set();
  for (const issue of issues) {
    if (!Object.hasOwn(ui.issueTexts, issue.code)) continue;
    const name = issue.subject === undefined ? null : label(issue.subject);
    const text = withNoun(ui.issueTexts[issue.code], ui, noun);
    lines.add(name ? `${text} (${name})` : text);
  }
  return [...lines];
}

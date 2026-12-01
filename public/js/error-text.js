// The text a person reads when the server refused a request. Pure, so that a test can run it
// without a page.

/**
 * The sentence for a refused request: the catalog text of its code and, for a refused change,
 * the texts of its issues. The server's `message` and the issues' messages are developer text
 * with internal ids and never reach the page. An unknown code gets the generic sentence.
 *
 * @param {{ code?: string, issues?: { code: string, subject?: string }[] } | null | undefined} body
 * @param {{ errors: Record<string, string>, issueTexts: Record<string, string>, common: { errorGeneric: string } }} ui
 * @param {(subject: string) => string | null} [label] Readable name of an issue subject, e.g. a team name.
 * @returns {string}
 */
export function errorMessage(body, ui, label = () => null) {
  const code = body?.code;
  const head =
    (code && Object.hasOwn(ui.errors, code) && ui.errors[code]) || ui.common.errorGeneric;
  return [head, ...issueLines(body?.issues ?? [], ui, label)].join(" ");
}

/**
 * One line per issue, without repeats: the catalog text of its code and, when the subject has a
 * readable name, that name. Issues of an unknown code are left out.
 *
 * @param {{ code: string, subject?: string }[]} issues
 * @param {{ issueTexts: Record<string, string> }} ui
 * @param {(subject: string) => string | null} [label]
 * @returns {string[]}
 */
export function issueLines(issues, ui, label = () => null) {
  const lines = new Set();
  for (const issue of issues) {
    if (!Object.hasOwn(ui.issueTexts, issue.code)) continue;
    const name = issue.subject === undefined ? null : label(issue.subject);
    lines.add(name ? `${ui.issueTexts[issue.code]} (${name})` : ui.issueTexts[issue.code]);
  }
  return [...lines];
}

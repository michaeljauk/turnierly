// The two inputs of a team row: when a typed name is checked, saved or thrown away. The inputs
// come in as arguments, so a test can drive them without a page.

import { cleanTeamName } from "./team-name.js";

/**
 * @typedef {{ id: string, name: string, shortName?: string }} Team
 * @typedef {{
 *   value: string,
 *   blur: () => void,
 *   addEventListener: (type: string, listener: (event: { key?: string, preventDefault?: () => void }) => void) => void,
 * }} RowInput
 */

/**
 * Enter and blur save (Enter blurs, and the change event of the blur saves, so a name goes out
 * once). Escape puts the stored names back. A name with a problem is not saved.
 *
 * @param {{
 *   nameInput: RowInput,
 *   shortInput: RowInput,
 *   current: () => Team,
 *   problemOf: (name: string) => string | null,
 *   showProblem: (problem: string | null) => void,
 *   rename: (before: Team, after: Team) => void,
 * }} row
 */
export function bindTeamRow({ nameInput, shortInput, current, problemOf, showProblem, rename }) {
  const check = () => {
    const problem = problemOf(cleanTeamName(nameInput.value));
    showProblem(problem);
    return problem === null;
  };
  const save = () => {
    const before = current();
    const name = cleanTeamName(nameInput.value);
    const shortName = cleanTeamName(shortInput.value);
    if (!check()) return;
    if (name === before.name && shortName === (before.shortName ?? "")) return;
    rename(before, shortName ? { id: before.id, name, shortName } : { id: before.id, name });
  };
  for (const node of [nameInput, shortInput]) {
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault?.();
        if (check()) node.blur();
      } else if (event.key === "Escape") {
        nameInput.value = current().name;
        shortInput.value = current().shortName ?? "";
        check();
        node.blur();
      }
    });
    node.addEventListener("change", save);
  }
  nameInput.addEventListener("input", check);
}

/**
 * Writes a team's stored names into its row, except into the field that has the focus. A name
 * field that is written holds a stored name again, so the problem of the text typed before goes.
 *
 * @param {{
 *   nameInput: { value: string },
 *   shortInput: { value: string },
 *   team: Team,
 *   focused: unknown,
 *   showProblem: (problem: string | null) => void,
 * }} row
 */
export function showStoredTeam({ nameInput, shortInput, team, focused, showProblem }) {
  if (nameInput !== focused) {
    nameInput.value = team.name;
    showProblem(null);
  }
  if (shortInput !== focused) shortInput.value = team.shortName ?? "";
}

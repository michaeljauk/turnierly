// Team list rules of the organiser page. Pure, so that a test can run them without a page. A
// team is its id: the id is made once when the team is added and never follows the name.

const ID_LENGTH = 40;
const NAME_LENGTH = 80;

/** Same rule as `sameTeamName` in src/core/teams.ts: case and outer spaces do not count. */
const key = (name) => name.trim().toLocaleLowerCase("de");

/**
 * True when another team already has this name.
 *
 * @param {{ id: string, name: string }[]} teams
 * @param {string} name
 * @param {string} [exceptId] The team being renamed.
 */
export function nameTaken(teams, name, exceptId) {
  return teams.some((x) => x.id !== exceptId && key(x.name) === key(name));
}

/**
 * A new id for a new team, readable and unique among `takenIds`. Adds it to `takenIds`.
 *
 * @param {string} name
 * @param {Set<string>} takenIds
 */
export function newTeamId(name, takenIds) {
  const stem =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, ID_LENGTH) || "team";
  let id = stem;
  for (let n = 2; takenIds.has(id); n++) id = `${stem}-${n}`;
  takenIds.add(id);
  return id;
}

/**
 * Teams from pasted lines, one per line, appended to `teams`. Empty lines are skipped. Answers
 * the full list, or the names that exist already (in the list or twice in the paste).
 *
 * @param {{ id: string, name: string, shortName?: string }[]} teams
 * @param {string} text
 * @returns {{ ok: true, teams: { id: string, name: string, shortName?: string }[] } | { ok: false, duplicates: string[] }}
 */
export function addTeams(teams, text) {
  const names = text
    .split("\n")
    .map((line) => line.trim().slice(0, NAME_LENGTH))
    .filter(Boolean);
  const next = [...teams];
  const duplicates = [];
  const takenIds = new Set(teams.map((x) => x.id));
  for (const name of names) {
    if (nameTaken(next, name)) duplicates.push(name);
    else next.push({ id: newTeamId(name, takenIds), name });
  }
  return duplicates.length > 0 ? { ok: false, duplicates } : { ok: true, teams: next };
}

/**
 * "FC Example (FCE)": how a team reads in a notice.
 *
 * @param {{ name: string, shortName?: string | null }} team
 */
export function teamLabel(team) {
  return team.shortName ? `${team.name} (${team.shortName})` : team.name;
}

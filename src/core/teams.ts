import type { Team } from "./types";

/**
 * Team identity. A team is its `id`: group slots, matches, results, ranks, overrides and
 * shoot-outs name the id, never the name. So a rename changes only what people read.
 */

/** The names a person reads. `shortName` null or absent means no short name. */
export interface TeamNames {
  name: string;
  shortName?: string | null;
}

export type RenameRefusal = "unknownTeam" | "duplicateTeamName";

export type RenameResult =
  | { ok: true; teams: Team[]; before: Team; after: Team }
  | { ok: false; reason: RenameRefusal };

/** Two names that people would read as the same team: case and outer spaces do not count. */
export function sameTeamName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");
}

/** Gives a team new names and keeps its id and its place in the list. */
export function renameTeam(
  teams: readonly Team[],
  { teamId, names }: { teamId: string; names: TeamNames },
): RenameResult {
  const before = teams.find((t) => t.id === teamId);
  if (!before) return { ok: false, reason: "unknownTeam" };
  if (teams.some((t) => t.id !== teamId && sameTeamName(t.name, names.name))) {
    return { ok: false, reason: "duplicateTeamName" };
  }
  const after: Team = names.shortName
    ? { id: teamId, name: names.name, shortName: names.shortName }
    : { id: teamId, name: names.name };
  return { ok: true, teams: teams.map((t) => (t.id === teamId ? after : t)), before, after };
}

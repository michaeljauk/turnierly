import { sameTeamName } from "../../public/js/team-name.js";
import type { Team } from "./types";

/**
 * Team identity. A team is its `id`: group slots, matches, results, ranks, overrides and
 * shoot-outs name the id, never the name. So a rename changes only what people read.
 */

/** The names a person reads, already cleaned by `cleanTeamName`. `shortName` null or absent means none. */
export interface TeamNames {
  name: string;
  shortName?: string | null;
}

export type RenameRefusal = "unknownTeam" | "duplicateTeamName";

export type RenameResult =
  | { ok: true; teams: Team[]; before: Team; after: Team; changed: boolean }
  | { ok: false; reason: RenameRefusal };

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
  const { name, shortName } = names;
  const after: Team = shortName ? { id: teamId, name, shortName } : { id: teamId, name };
  const changed =
    before.name !== after.name || (before.shortName ?? null) !== (after.shortName ?? null);
  return {
    ok: true,
    teams: teams.map((t) => (t.id === teamId ? after : t)),
    before,
    after,
    changed,
  };
}

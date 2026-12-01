// Types of team-list.js for the tests. Not used by the pages.
export interface TeamRow {
  id: string;
  name: string;
  shortName?: string;
}
export function nameTaken(teams: TeamRow[], name: string, exceptId?: string): boolean;
export function newTeamId(name: string, takenIds: Set<string>): string;
export function addTeams(
  teams: TeamRow[],
  text: string,
): { ok: true; teams: TeamRow[] } | { ok: false; duplicates: string[] };
export function teamLabel(team: { name: string; shortName?: string | null }): string;

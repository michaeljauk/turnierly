// Types of team-rename.js for the tests. Not used by the pages.
export interface Team {
  id: string;
  name: string;
  shortName?: string;
}
export interface RenamerDeps {
  write: (
    command: object,
    options?: { expectedVersion?: number },
  ) => Promise<{ version: number } | null>;
  showTeam: (team: Team) => void;
  storedTeam: (teamId: string) => Promise<Team | undefined>;
  toast: (toast: { text: string; action?: { label: string; run: () => void } }) => void;
  texts: { renamed: (before: Team, after: Team) => string; undo: string; undone: string };
}
export function createRenamer(
  deps: RenamerDeps,
): (change: {
  before: Team;
  after: Team;
  undoable: boolean;
  expectedVersion?: number;
}) => Promise<void>;

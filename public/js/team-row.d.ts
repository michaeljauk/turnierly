// Types of team-row.js for the tests. Not used by the pages.
import type { Team } from "./team-rename.js";
export interface RowInput {
  value: string;
  blur: () => void;
  addEventListener: (
    type: string,
    listener: (event: { key?: string; preventDefault?: () => void }) => void,
  ) => void;
}
export function bindTeamRow(row: {
  nameInput: RowInput;
  shortInput: RowInput;
  current: () => Team;
  problemOf: (name: string) => string | null;
  showProblem: (problem: string | null) => void;
  rename: (before: Team, after: Team) => void;
}): void;

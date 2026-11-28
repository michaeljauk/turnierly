/**
 * Problems in a tournament state. `error` means the state is inconsistent and a write should be
 * refused. `warning` means the state is usable but needs attention (a schedule clash after a
 * manual reorder, an override that does not apply).
 */
export type IssueCode =
  | "duplicateId"
  | "duplicateMatchNumber"
  | "emptyTiebreakOrder"
  | "duplicateCriterion"
  | "unknownStage"
  | "unknownGroup"
  | "unknownMatch"
  | "unknownTeam"
  | "unknownRef"
  | "invalidTime"
  | "extraMatch"
  | "missingMatch"
  | "overlappingSources"
  | "undecidedKnockout"
  | "groupStageMismatch"
  | "duplicateEntrant"
  | "teamInTwoGroups"
  | "rankOutOfRange"
  | "selfMatch"
  | "matchTeamNotInGroup"
  | "finalWithoutScore"
  | "fieldOutOfRange"
  | "duplicatePlace"
  | "cycle"
  | "overrideRejected"
  | "invalidShootout"
  | "scheduleConflict"
  /** The room could not load its stored state; it serves the last good snapshot. */
  | "storedStateInvalid";

export interface Issue {
  severity: "error" | "warning";
  code: IssueCode;
  message: string;
  /** Id of the entity the issue is about (match, group, team, override target). */
  subject?: string;
}

/** Collects issues and drops exact repeats. */
export class IssueList {
  private readonly seen = new Set<string>();
  readonly items: Issue[] = [];

  add(issue: Issue): void {
    const key = `${issue.severity}|${issue.code}|${issue.subject ?? ""}|${issue.message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.items.push(issue);
  }
}

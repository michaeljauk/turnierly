// Types of views.js for the tests. Not used by the pages.
/** A team (`kind` "team" with `teamId`) or a placeholder with a `label` until it is decided. */
type Participant = { kind: string; teamId?: string; label?: { key: string } };
type Score = { home: number; away: number };
type ScheduleMatch = {
  id: string;
  number: number;
  groupId?: string | null;
  field: number | string;
  scheduledAt: string;
  expectedAt?: string | null;
  expectedNotBefore?: boolean;
  status: string;
  home: Participant;
  away: Participant;
  score?: Score | null;
  penalties?: Score | null;
  decides?: { winner: number } | null;
};
type ScheduleSnapshot = {
  tournament?: { fieldNoun?: string };
  teams: { id: string; name: string; shortName?: string | null }[];
  groups: { id: string; name: string }[];
  stages: { id: string; name: string }[];
  matches: ScheduleMatch[];
};
type ScheduleOptions = {
  short?: boolean;
  hideField?: boolean;
  penaltyBelow?: boolean;
  fieldShort?: boolean;
  boxes?: boolean;
  numberDigits?: number;
  planOnly?: boolean;
};

/** One match as a list item. `field: false` leaves the field out (a lane names it in its heading). */
export function matchItem(
  snapshot: ScheduleSnapshot,
  match: ScheduleMatch,
  options?: { short?: boolean; number?: boolean; field?: boolean },
): unknown;

/** The heading of the final stage in the print view. */
export function bracketHeading(
  all: { field: number | string }[],
  stage: { field: number | string }[],
  noun: string,
): string;

/** The schedule as a DOM element; the type of the element comes from the DOM the caller has. */
export function scheduleTable(
  snapshot: ScheduleSnapshot,
  filter: { group?: string; team?: string },
  options: ScheduleOptions,
): unknown;

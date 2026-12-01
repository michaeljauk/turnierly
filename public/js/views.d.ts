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
  status: string;
  home: Participant;
  away: Participant;
  score?: Score | null;
  penalties?: Score | null;
  decides?: { winner: number } | null;
};
type ScheduleSnapshot = {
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
};

/** The schedule as a DOM element; the type of the element comes from the DOM the caller has. */
export function scheduleTable(
  snapshot: ScheduleSnapshot,
  filter: { group?: string; team?: string },
  options: ScheduleOptions,
): unknown;

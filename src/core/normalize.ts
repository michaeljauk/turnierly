import { isParticipantRef } from "./refs";
import {
  DEFAULT_TIEBREAK_ORDER,
  type Group,
  type Match,
  type ParticipantRef,
  type RankOverride,
  type Score,
  type Stage,
  type Team,
  type TiebreakShootout,
  type TournamentState,
} from "./types";

type Loose = Record<string, unknown>;

/** The array's object entries; anything else becomes an empty list. */
const objects = (value: unknown): Loose[] =>
  Array.isArray(value) ? (value.filter((v) => typeof v === "object" && v !== null) as Loose[]) : [];

/**
 * Ids are strings everywhere. A finite number (as an older export or a hand-written JSON may
 * hold) becomes its decimal string; anything else is no id. Entities without an id are dropped.
 */
const asId = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

const asScore = (value: unknown): Score | null => {
  if (typeof value !== "object" || value === null) return null;
  const { home, away } = value as Loose;
  return typeof home === "number" && typeof away === "number" ? { home, away } : null;
};

/** Stringifies numeric ids inside a ref; a ref that is still malformed stays as it is. */
const asRef = (value: unknown): ParticipantRef => {
  if (typeof value !== "object" || value === null) return value as ParticipantRef;
  const r = { ...(value as Loose) };
  for (const key of ["teamId", "groupId", "matchId", "stageId"]) {
    if (key in r) r[key] = asId(r[key]) ?? r[key];
  }
  return (isParticipantRef(r) ? r : value) as ParticipantRef;
};

/**
 * Fills the gaps of a stored state, so the pure functions never throw on data from an older
 * version or a broken import:
 * - missing collections become empty, a missing tiebreak order becomes the default;
 * - numeric ids become strings (in entities and refs); entities without an id are dropped;
 * - a match without `score` or `penalties` (or with a malformed one) gets null;
 * - a group without entrants gets an empty list; a shoot-out without a team list is dropped.
 * Malformed refs stay as they are; the evaluation treats them as unknown and reports an issue.
 */
export function normalizeState(state: TournamentState): TournamentState {
  const raw = (typeof state === "object" && state !== null ? state : {}) as Loose;
  const settings = (
    typeof raw.settings === "object" && raw.settings !== null ? raw.settings : {}
  ) as Partial<TournamentState["settings"]>;
  const withId = <T>(list: Loose[], map: (o: Loose, id: string) => T): T[] =>
    list.flatMap((o) => {
      const id = asId(o.id);
      return id === undefined ? [] : [map(o, id)];
    });

  return {
    settings: {
      points: settings.points ?? { win: 3, draw: 1, loss: 0 },
      tiebreakOrder: Array.isArray(settings.tiebreakOrder)
        ? settings.tiebreakOrder
        : [...DEFAULT_TIEBREAK_ORDER],
      timezone: settings.timezone ?? "Europe/Vienna",
      startAt: settings.startAt ?? "",
      ...(settings.lotSeed === undefined ? {} : { lotSeed: settings.lotSeed }),
    },
    teams: withId(objects(raw.teams), (t, id) => ({ ...(t as unknown as Team), id })),
    stages: withId(objects(raw.stages), (s, id) => ({ ...(s as unknown as Stage), id })),
    groups: withId(objects(raw.groups), (g, id) => ({
      ...(g as unknown as Group),
      id,
      stageId: asId(g.stageId) ?? (g.stageId as string),
      // Entrants keep malformed entries (e.g. null), so validation can name them.
      entrants: Array.isArray(g.entrants) ? g.entrants.map(asRef) : [],
    })),
    matches: withId(objects(raw.matches), (m, id) => {
      const groupId = asId(m.groupId);
      const match: Match = {
        ...(m as unknown as Match),
        id,
        stageId: asId(m.stageId) ?? (m.stageId as string),
        home: asRef(m.home),
        away: asRef(m.away),
        score: asScore(m.score),
        penalties: asScore(m.penalties),
      };
      if (groupId === undefined) delete match.groupId;
      else match.groupId = groupId;
      return match;
    }),
    overrides: objects(raw.overrides).map((o) => ({
      ...(o as unknown as RankOverride),
      stageId: asId(o.stageId) ?? (o.stageId as string),
      groupId: asId(o.groupId) ?? (o.groupId as string),
      teamId: asId(o.teamId) ?? (o.teamId as string),
    })),
    shootouts: objects(raw.shootouts).flatMap((s): TiebreakShootout[] => {
      const groupId = asId(s.groupId);
      if (groupId === undefined || !Array.isArray(s.teamIds)) return [];
      const teamIds = s.teamIds.map(asId);
      if (teamIds.some((t) => t === undefined)) return [];
      return [{ groupId, teamIds: teamIds as string[] }];
    }),
  };
}

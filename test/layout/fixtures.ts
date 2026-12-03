import type { Match, TournamentState } from "../../src/core/types";
import { buildPublicSnapshot, type PublicSnapshot } from "../../src/room/snapshot";

/** What a TV fixture varies: the size of the plan, the live matches and the length of the names. */
export interface PlanSpec {
  /** Teams per group, one group per entry. */
  groups: number[];
  /** Matches in the plan, taken round by round across the groups. */
  matches: number;
  /** Live matches, one after another across the fields: more than `fields` puts two on one. */
  live: number;
  fields: number;
  longNames: boolean;
  /** Teams have a short name: "distinct" gives each its own, "same" repeats the name. */
  shortNames?: "distinct" | "same";
}

const SHORT_NAMES = [
  "FC Example",
  "SV Sample",
  "TSV Muster",
  "SC Beispiel",
  "Union Test",
  "ASK Probe",
  "FC Demo",
  "SG Modell",
];
const LONG_PARTS = [
  "Sportverein Example Nord 1920",
  "Spielgemeinschaft Obergrafendorf-Neustift",
  "Sportverein Musterhausen am Stausee",
  "Fußballclub Beispieldorf Junioren",
  "Turn- und Sportunion Probenau",
];

const teamName = (index: number, longNames: boolean): string => {
  const names = longNames ? LONG_PARTS : SHORT_NAMES;
  const round = Math.floor(index / names.length) + 1;
  return `${names[index % names.length]} ${round}`;
};

/** Round-robin pairs of team ids, round by round. */
function roundRobin(ids: string[]): [string, string][][] {
  const list = ids.length % 2 === 0 ? [...ids] : [...ids, ""];
  const rounds: [string, string][][] = [];
  for (let r = 0; r < list.length - 1; r++) {
    const pairs: [string, string][] = [];
    for (let i = 0; i < list.length / 2; i++) {
      const home = list[i]!;
      const away = list[list.length - 1 - i]!;
      if (home && away) pairs.push([home, away]);
    }
    rounds.push(pairs);
    list.splice(1, 0, list.pop()!);
  }
  return rounds;
}

/** A public snapshot built by the real room code, with a plan that has the given shape. */
export function tvSnapshot(spec: PlanSpec): PublicSnapshot {
  let teamIndex = 0;
  const teams = spec.groups.flatMap((size, g) =>
    Array.from({ length: size }, () => {
      const id = `t${teamIndex}`;
      const name = teamName(teamIndex, spec.longNames);
      const shortName =
        spec.shortNames === "distinct"
          ? `T${teamIndex + 1}`
          : spec.shortNames === "same"
            ? name
            : undefined;
      teamIndex++;
      return { id, name, shortName, group: g };
    }),
  );
  const groups = spec.groups.map((_, g) => ({
    id: `g${g}`,
    stageId: "groups",
    name: `Gruppe ${String.fromCharCode(65 + g)}`,
    entrants: teams
      .filter((t) => t.group === g)
      .map((t) => ({ kind: "team" as const, teamId: t.id })),
  }));
  const perGroup = groups.map((g) =>
    roundRobin(teams.filter((t) => t.group === groups.indexOf(g)).map((t) => t.id)),
  );
  const pairs: { group: number; round: number; home: string; away: string }[] = [];
  for (let round = 0; round < 8; round++) {
    for (let g = 0; g < groups.length; g++) {
      for (const [home, away] of perGroup[g]?.[round] ?? [])
        pairs.push({ group: g, round, home, away });
    }
  }
  const current = Math.min(Math.floor(spec.matches / 3), spec.matches - spec.live);
  const matches: Match[] = pairs.slice(0, spec.matches).map((pair, i) => {
    const status = i < current ? "final" : i < current + spec.live ? "live" : "scheduled";
    const hour = 9 + Math.floor((Math.floor(i / spec.fields) * 14) / 60);
    const minute = (Math.floor(i / spec.fields) * 14) % 60;
    return {
      id: `m${i + 1}`,
      number: i + 1,
      stageId: "groups",
      groupId: `g${pair.group}`,
      field: (i % spec.fields) + 1,
      round: pair.round + 1,
      scheduledAt: `2027-01-09T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
      home: { kind: "team", teamId: pair.home },
      away: { kind: "team", teamId: pair.away },
      score: status === "scheduled" ? null : { home: (i * 7) % 4, away: (i * 5) % 3 },
      penalties: null,
      status,
    };
  });
  const state: TournamentState = {
    settings: {
      points: { win: 3, draw: 1, loss: 0 },
      tiebreakOrder: ["points", "goalDifference", "goalsFor", "headToHead", "lots"],
      timezone: "Europe/Vienna",
      startAt: "2027-01-09T09:00",
    },
    teams: teams.map(({ id, name, shortName }) => ({ id, name, shortName })),
    stages: [
      {
        id: "groups",
        kind: "group",
        order: 1,
        matchMinutes: 12,
        pauseMinutes: 2,
        fields: spec.fields,
      },
    ],
    groups,
    matches,
    overrides: [],
  };
  const meta = {
    tournamentId: "t1",
    orgId: "o1",
    slug: "example-cup",
    name: spec.longNames ? "Internationales Hallenturnier um den Wanderpokal" : "Example Cup",
    date: "2027-01-09",
    venue: "Sporthalle Beispiel",
    visibility: "public" as const,
    createdAt: "2027-01-01T00:00:00Z",
    helperLinks: [],
  };
  return buildPublicSnapshot(meta, state, 1, "2027-01-09T10:00:00Z");
}

/** The fixtures of the TV layout check. */
export const FIXTURES: Record<string, PlanSpec> = {
  "3 matches": { groups: [3], matches: 3, live: 1, fields: 1, longNames: false },
  "8 matches": { groups: [4, 4], matches: 8, live: 1, fields: 2, longNames: false },
  "36 matches": { groups: [4, 4, 4, 4, 4, 4], matches: 36, live: 1, fields: 2, longNames: false },
  "long names": { groups: [4, 4], matches: 8, live: 1, fields: 2, longNames: true },
  "2 live matches": { groups: [4, 4], matches: 8, live: 2, fields: 2, longNames: false },
  "2 live matches, long names": {
    groups: [4, 4],
    matches: 8,
    live: 2,
    fields: 2,
    longNames: true,
  },
  "1 field, 1 live": { groups: [4], matches: 6, live: 1, fields: 1, longNames: false },
  "1 field, 2 live matches": { groups: [4], matches: 6, live: 2, fields: 1, longNames: false },
  "2 fields, 3 live matches, long names": {
    groups: [4, 4],
    matches: 12,
    live: 3,
    fields: 2,
    longNames: true,
  },
  "4 fields, 5 live matches, long names": {
    groups: [4, 4, 4, 4],
    matches: 24,
    live: 5,
    fields: 4,
    longNames: true,
  },
  "4 fields, 7 live matches, long names": {
    groups: [4, 4, 4, 4],
    matches: 24,
    live: 7,
    fields: 4,
    longNames: true,
  },
  "4 fields, 7 live matches, long names, short names": {
    groups: [4, 4, 4, 4],
    matches: 24,
    live: 7,
    fields: 4,
    longNames: true,
    shortNames: "distinct",
  },
  "4 fields, 7 live matches, long names, short names equal to the names": {
    groups: [4, 4, 4, 4],
    matches: 24,
    live: 7,
    fields: 4,
    longNames: true,
    shortNames: "same",
  },
  "4 fields, 1 live": { groups: [4, 4, 4, 4], matches: 24, live: 1, fields: 4, longNames: false },
  "4 fields, 2 live": { groups: [4, 4, 4, 4], matches: 24, live: 2, fields: 4, longNames: false },
  "3 fields": { groups: [4, 4, 4], matches: 18, live: 3, fields: 3, longNames: false },
  "4 fields": { groups: [4, 4, 4, 4], matches: 24, live: 4, fields: 4, longNames: false },
  "4 fields, long names": {
    groups: [4, 4, 4, 4],
    matches: 24,
    live: 4,
    fields: 4,
    longNames: true,
  },
};

/** The matches that run in `snapshot`, as the layout check names them. */
export const liveMatches = (snapshot: PublicSnapshot): { id: string; number: number }[] =>
  snapshot.matches
    .filter((match) => match.status === "live")
    .map(({ id, number }) => ({ id, number }));

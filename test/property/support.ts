import fc from "fast-check";
import { semifinalBracket } from "../../src/core/bracket";
import { scheduleGroupStage, scheduleSpecs, stageEnd } from "../../src/core/schedule";
import type {
  Group,
  Match,
  Stage,
  Team,
  TiebreakCriterion,
  TournamentState,
} from "../../src/core/types";
import { cleanTeamName } from "../../public/js/team-name.js";
import { group, groupStage, settings } from "../core/fixtures";

/** A fixed seed makes every run reproducible. Change it to explore other inputs. */
export const SEED = 20261201;
/** Runs per property. Raise it locally to search harder. */
export const NUM_RUNS = 100;

/** Options for `fc.assert`: the same seed and run count in every property file. */
export const runOptions = { seed: SEED, numRuns: NUM_RUNS } as const;

export const START = "2027-01-09T09:00";

/** Team ids `<prefix>1` to `<prefix>n`. */
export const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

export const teamCount = fc.integer({ min: 2, max: 12 });
export const fieldCount = fc.integer({ min: 1, max: 4 });
export const legCount = fc.constantFrom<1 | 2>(1, 2);

/** One to three groups of 2 to 8 teams, with ids that are unique over the whole stage. */
export const groupSizes = fc.array(fc.integer({ min: 2, max: 8 }), { minLength: 1, maxLength: 3 });

export function groupsOfSizes(sizes: readonly number[]): Group[] {
  return sizes.map((size, i) => group(`G${i + 1}`, ids(`G${i + 1}T`, size)));
}

export const goals = fc.integer({ min: 0, max: 7 });

/** Points for a win, a draw and a loss, with loss <= draw <= win so a loss never beats a draw. */
export const pointsRule = fc
  .tuple(
    fc.integer({ min: 1, max: 5 }),
    fc.integer({ min: 0, max: 5 }),
    fc.integer({ min: 0, max: 5 }),
  )
  .map(([win, draw, loss]) => {
    const drawPoints = Math.min(draw, win);
    return { win, draw: drawPoints, loss: Math.min(loss, drawPoints) };
  });

/** Criteria that rank by one number per team. Head-to-head and penalties need the other teams. */
const SIMPLE_CRITERIA = ["points", "goalDifference", "goalsFor"] as const;

/**
 * A non-empty selection of criteria in any order, closed by lots so no tie is left. Head-to-head
 * and penalties are in the pool: they have no value per team, so only the properties that need no
 * such value (sums, total order, entry-order independence) can rely on them.
 */
export const tiebreakOrder: fc.Arbitrary<TiebreakCriterion[]> = fc
  .shuffledSubarray([...SIMPLE_CRITERIA, "headToHead", "penalties"] as const, { minLength: 1 })
  .map((order) => [...order, "lots"]);

const playedFraction = fc.integer({ min: 0, max: 100 });

export const plannedTournament: fc.Arbitrary<TournamentState> = fc
  .record({
    sizes: fc.tuple(fc.integer({ min: 2, max: 5 }), fc.integer({ min: 2, max: 5 })),
    fields: fc.integer({ min: 1, max: 3 }),
    legs: legCount,
    shortNames: fc.boolean(),
    playedPercent: playedFraction,
    scores: fc.array(fc.tuple(goals, goals), { minLength: 40, maxLength: 40 }),
  })
  .map(({ sizes, fields, legs, shortNames, playedPercent, scores }) => {
    const groups = groupsOfSizes(sizes) as [Group, Group];
    const groupStageConfig: Stage = groupStage({ fields, legs });
    const knockoutStage: Stage = {
      ...groupStage({ fields: 1 }),
      id: "ko",
      kind: "bracket",
      order: 2,
    };
    const groupMatches = scheduleGroupStage(groupStageConfig, groups, { start: START });
    const knockout = scheduleSpecs(knockoutStage, semifinalBracket("ko", groups), {
      start: stageEnd(groupStageConfig, groupMatches) as string,
      firstNumber: groupMatches.length + 1,
    });
    const played = Math.floor((groupMatches.length * playedPercent) / 100);
    const matches: Match[] = [...groupMatches, ...knockout].map((m, i) => {
      const score = scores[i % scores.length];
      if (m.groupId === undefined || i >= played || score === undefined) return m;
      return { ...m, score: { home: score[0], away: score[1] }, status: "final" };
    });
    const teams: Team[] = groups.flatMap((g) =>
      g.entrants.map((e, i) => {
        const id = e.kind === "team" ? e.teamId : "";
        return shortNames
          ? { id, name: `FC ${id}`, shortName: `T${i + 1}` }
          : { id, name: `FC ${id}` };
      }),
    );
    return {
      settings: settings(),
      teams,
      stages: [groupStageConfig, knockoutStage],
      groups,
      matches,
      overrides: [],
    };
  });

const NAME_LETTERS = "ABCDEFabcdef0123456789 äöüß-".split("");

/** A name as an organiser could enter it: cleaned, never empty. */
export const validTeamName: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...NAME_LETTERS), minLength: 1, maxLength: 16 })
  .map(cleanTeamName)
  .filter((name) => name.length > 0);

/** The longest short name the schema accepts. */
const SHORT_NAME_MAX = 12;
/** One run in this many has no short name. */
const NO_SHORT_NAME_EVERY = 3;

export const optionalShortName: fc.Arbitrary<string | null> = fc.option(
  validTeamName
    .map((name) => cleanTeamName(name.slice(0, SHORT_NAME_MAX)))
    .filter((name) => name.length > 0),
  { nil: null, freq: NO_SHORT_NAME_EVERY },
);

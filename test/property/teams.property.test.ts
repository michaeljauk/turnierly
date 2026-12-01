import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { tournamentStateSchema } from "../../src/core/schema";
import { renameTeam } from "../../src/core/teams";
import type { TournamentState } from "../../src/core/types";
import { validateTournament } from "../../src/core/validate";
import { optionalShortName, plannedTournament, runOptions, validTeamName } from "./support";

const rename = fc.record({
  tournament: plannedTournament,
  teamIndex: fc.nat(),
  name: validTeamName,
  shortName: optionalShortName,
});

type Rename = typeof rename extends fc.Arbitrary<infer T> ? T : never;

/** Renames one team the way the room does: only the team list changes. */
function renamed(
  state: TournamentState,
  teamId: string,
  names: { name: string; shortName: string | null },
): TournamentState | undefined {
  const result = renameTeam(state.teams, { teamId, names });
  return result.ok ? { ...state, teams: result.teams } : undefined;
}

/** Runs `check` for every generated rename that the rules accept. */
const acceptedRename = (check: (input: Rename, teamId: string, after: TournamentState) => void) =>
  fc.property(rename, (input) => {
    const target = input.tournament.teams[input.teamIndex % input.tournament.teams.length]!;
    const after = renamed(input.tournament, target.id, input);
    fc.pre(after !== undefined);
    check(input, target.id, after!);
  });

describe("rename a team in a planned tournament", () => {
  it("starts from a tournament that validates", () => {
    fc.assert(
      fc.property(plannedTournament, (state) => {
        expect(validateTournament(state)).toEqual([]);
      }),
      runOptions,
    );
  });

  it("keeps every group slot, match, result and final-round reference", () => {
    fc.assert(
      acceptedRename((input, _teamId, after) => {
        expect(after.groups).toEqual(input.tournament.groups);
        expect(after.matches).toEqual(input.tournament.matches);
        expect(after.stages).toEqual(input.tournament.stages);
        expect(after.overrides).toEqual(input.tournament.overrides);
        const teamIds = new Set(after.teams.map((t) => t.id));
        const slots = after.groups.flatMap((g) => g.entrants);
        const sides = after.matches.flatMap((m) => [m.home, m.away]);
        for (const ref of [...slots, ...sides]) {
          if (ref.kind === "team") expect(teamIds.has(ref.teamId)).toBe(true);
        }
      }),
      runOptions,
    );
  });

  it("keeps the tournament valid", () => {
    fc.assert(
      acceptedRename((_input, _teamId, after) => {
        expect(validateTournament(after)).toEqual([]);
        expect(tournamentStateSchema.safeParse(after).success).toBe(true);
      }),
      runOptions,
    );
  });

  it("keeps the id and the place of the team, and changes only its names", () => {
    fc.assert(
      acceptedRename((input, teamId, after) => {
        expect(after.teams.map((t) => t.id)).toEqual(input.tournament.teams.map((t) => t.id));
        const team = after.teams.find((t) => t.id === teamId)!;
        expect(team.name).toBe(input.name);
        expect(team.shortName ?? null).toBe(input.shortName);
      }),
      runOptions,
    );
  });

  it("gives the original tournament back when the rename is reversed", () => {
    fc.assert(
      acceptedRename((input, teamId, after) => {
        const before = input.tournament.teams.find((t) => t.id === teamId)!;
        const back = renamed(after, teamId, {
          name: before.name,
          shortName: before.shortName ?? null,
        });
        expect(back).toEqual(input.tournament);
      }),
      runOptions,
    );
  });
});

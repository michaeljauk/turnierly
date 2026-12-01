import { describe, expect, it } from "vitest";
import { addTeams, nameTaken } from "../public/js/team-list.js";

/** Team list rules of the organiser page: duplicates are refused before anything is saved. */
const teams = [
  { id: "fc-nordhang", name: "FC Nordberg" },
  { id: "sv-musterdorf", name: "SV Musterdorf" },
];

describe("team list", () => {
  it("finds a name another team has, whatever the case and outer spaces", () => {
    expect(nameTaken(teams, "  sv musterdorf ")).toBe(true);
    expect(nameTaken(teams, "SV Musterdorf", "sv-musterdorf")).toBe(false);
    expect(nameTaken(teams, "SV Musterdorf 2")).toBe(false);
  });

  it("adds pasted teams with new ids and keeps the ids of the teams it has", () => {
    const added = addTeams(teams, "FC Nordhang\n\n  SK am See  \n");
    expect(added).toEqual({
      ok: true,
      teams: [
        ...teams,
        // The renamed team keeps "fc-nordhang", so the new team gets another id.
        { id: "fc-nordhang-2", name: "FC Nordhang" },
        { id: "sk-am-see", name: "SK am See" },
      ],
    });
  });

  it("refuses a pasted name that exists or comes twice", () => {
    expect(addTeams(teams, "fc nordberg\nSK am See\nsk am see")).toEqual({
      ok: false,
      duplicates: ["fc nordberg", "sk am see"],
    });
  });
});

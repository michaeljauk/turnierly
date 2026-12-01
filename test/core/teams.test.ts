import { describe, expect, it } from "vitest";
import { renameTeam } from "../../src/core/teams";
import type { Team } from "../../src/core/types";

describe("rename a team", () => {
  it("is no change when the names stay, whatever the key order of the stored team", () => {
    const stored = { shortName: "FCN", name: "FC Nordhang", id: "fc-nordhang" } as Team;
    const result = renameTeam([stored], {
      teamId: "fc-nordhang",
      names: { name: "FC Nordhang", shortName: "FCN" },
    });
    expect(result).toMatchObject({ ok: true, changed: false });
  });

  it("is no change when a team without short name gets none", () => {
    const result = renameTeam([{ id: "a", name: "A" }], {
      teamId: "a",
      names: { name: "A", shortName: null },
    });
    expect(result).toMatchObject({ ok: true, changed: false });
  });

  it.each([
    ["name", { name: "B", shortName: null }],
    ["short name", { name: "A", shortName: "AA" }],
  ])("is a change when the %s differs", (_what, names) => {
    const result = renameTeam([{ id: "a", name: "A" }], { teamId: "a", names });
    expect(result).toMatchObject({ ok: true, changed: true });
  });
});

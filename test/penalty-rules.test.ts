import { describe, expect, it } from "vitest";
import { decidingPenalties, needsWinner, penaltiesAllowed } from "../public/js/match-rules.js";
import { baseSettings, command, json, setUpCup, signInAs } from "./helpers/api";
import { adminState, helperCommand, levelKnockout, playGroups } from "./helpers/cup";

/**
 * A penalty shoot-out decides a level knockout match. The room takes one only where it decides
 * something, and only with a winner. The helper page uses the same rules (public/js/match-rules.js).
 */

const SEMIFINAL = "finals-sf1";

describe("the shoot-out rules", () => {
  it("ask for a winner in a knockout match only", () => {
    expect(needsWinner({ groupId: null })).toBe(true);
    expect(needsWinner({})).toBe(true);
    expect(needsWinner({ groupId: "A" })).toBe(false);
  });

  it("count a level shoot-out as no decision", () => {
    expect(decidingPenalties({ home: 4, away: 3 })).toBe(true);
    expect(decidingPenalties({ home: 4, away: 4 })).toBe(false);
  });

  it("allow a shoot-out in a group match only when the tiebreak order uses them", () => {
    expect(penaltiesAllowed({ groupId: "A" }, ["points", "goalDifference"])).toBe(false);
    expect(penaltiesAllowed({ groupId: "A" }, ["points", "penalties"])).toBe(true);
    expect(penaltiesAllowed({ groupId: null }, ["points"])).toBe(true);
  });
});

describe("penalties in the room", () => {
  it("refuses a level shoot-out in a knockout match", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "pens-level");
    await playGroups(cookie, "pens-level", token);
    const seen = await levelKnockout(token, SEMIFINAL);
    const level = await helperCommand(token, {
      type: "setPenalties",
      matchId: SEMIFINAL,
      penalties: { home: 4, away: 4 },
      expectedVersion: seen,
    });
    expect({ status: level.status, code: (await json(level)).code }).toEqual({
      status: 422,
      code: "penaltiesLevel",
    });
    const deciding = await helperCommand(token, {
      type: "setPenalties",
      matchId: SEMIFINAL,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen,
    });
    expect(deciding.status).toBe(200);
  });

  it("lets only the organisers change the shoot-out after Abpfiff", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "pens-final");
    await playGroups(cookie, "pens-final", token);
    const seen = await levelKnockout(token, SEMIFINAL);
    const pens = (penalties: { home: number; away: number }, expectedVersion: number) => ({
      type: "setPenalties",
      matchId: SEMIFINAL,
      penalties,
      expectedVersion,
    });
    expect((await helperCommand(token, pens({ home: 4, away: 3 }, seen))).status).toBe(200);
    const finished = await helperCommand(token, { type: "finishMatch", matchId: SEMIFINAL });
    const { version } = await json<{ version: number }>(finished);
    const helper = await helperCommand(token, pens({ home: 5, away: 3 }, version));
    expect({ status: helper.status, code: (await json(helper)).code }).toEqual({
      status: 409,
      code: "penaltiesFinal",
    });
    const organiser = await command(cookie, "pens-final", pens({ home: 5, away: 3 }, version));
    expect(organiser.status).toBe(200);
  });

  it("refuses a shoot-out in a group match", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "pens-group");
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const started = await adminState(cookie, "pens-group");
    const res = await helperCommand(token, {
      type: "setPenalties",
      matchId,
      penalties: { home: 4, away: 3 },
      expectedVersion: started.version,
    });
    expect({ status: res.status, code: (await json(res)).code }).toEqual({
      status: 422,
      code: "penaltiesInGroupMatch",
    });
  });

  it("takes a group shoot-out when the tiebreak order uses group shoot-outs", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "pens-tiebreak");
    const before = await adminState(cookie, "pens-tiebreak");
    const settings = await command(cookie, "pens-tiebreak", {
      type: "updateSettings",
      expectedVersion: before.version,
      settings: { ...baseSettings, tiebreakOrder: ["points", "penalties", "lots"] },
    });
    expect(settings.status).toBe(200);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const started = await adminState(cookie, "pens-tiebreak");
    const res = await helperCommand(token, {
      type: "setPenalties",
      matchId,
      penalties: { home: 4, away: 3 },
      expectedVersion: started.version,
    });
    expect(res.status).toBe(200);
  });
});

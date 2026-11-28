/**
 * Cold review of the second m4 fix round (uncommitted on top of c45102d). Each test states an
 * invariant; the tests that fail show where the fix round breaks it.
 */
import { describe, expect, it } from "vitest";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { baseSettings, call, command, json, setUpCup, signInAs } from "./helpers/api";

interface Answer {
  ok: boolean;
  code?: string;
  version: number;
  changed?: boolean;
  data?: Record<string, unknown> | null;
  snapshot: PublicSnapshot;
}

const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

async function run(cookie: string, slug: string, cmd: Record<string, unknown>) {
  const { version } = await adminState(cookie, slug);
  return command(cookie, slug, { ...cmd, expectedVersion: version });
}

const outcome = async (res: Response) => ({
  status: res.status,
  code: (await json(res.clone())).code,
});

/** Plays every group match 2:0 for the team with the lower id: a1 > a2 > a3, b1 > b2 > b3. */
async function playGroups(cookie: string, slug: string, token: string): Promise<void> {
  const state = await adminState(cookie, slug);
  for (const m of state.state.matches.filter((x) => x.stageId === "groups")) {
    const homeId = m.home.kind === "team" ? m.home.teamId : "";
    const awayId = m.away.kind === "team" ? m.away.teamId : "";
    const side = homeId < awayId ? "home" : "away";
    expect((await helperCommand(token, { type: "startMatch", matchId: m.id })).status).toBe(200);
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    expect((await helperCommand(token, { type: "finishMatch", matchId: m.id })).status).toBe(200);
  }
}

/** A semifinal at 1:1, entered by the helper. Answers the version the helper saw. */
async function levelSemifinal(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug);
  await playGroups(cookie, slug, token);
  const sf = "finals-sf1";
  await helperCommand(token, { type: "startMatch", matchId: sf });
  await helperCommand(token, {
    type: "goal",
    matchId: sf,
    side: "home",
    delta: 1,
  });
  const seen = await json<Answer>(
    await helperCommand(token, {
      type: "goal",
      matchId: sf,
      side: "away",
      delta: 1,
    }),
  );
  return { cookie, token, sf, seen };
}

describe("review m4-fix2: after list", () => {
  it("does not excuse the sender's own entry on another match", async () => {
    const { token, sf, seen } = await levelSemifinal("fix2-other-match");
    await helperCommand(token, { type: "startMatch", matchId: "finals-sf2" });
    const other = await helperCommand(token, {
      type: "goal",
      matchId: "finals-sf2",
      side: "home",
      delta: 1,
      clientId: "other-match-0001",
    });
    expect(other.status).toBe(200);
    // An own goal on sf1 that the correction does not name.
    await helperCommand(token, {
      type: "goal",
      matchId: sf,
      side: "home",
      delta: 1,
    });
    const res = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      after: ["other-match-0001"],
    });
    expect(await outcome(res)).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("does not excuse an entry of another phone on the same link", async () => {
    const { token, sf, seen } = await levelSemifinal("fix2-phone-b");
    // Phone A queued a goal (own-a-0001), phone B entered a goal on the same match.
    await helperCommand(token, {
      type: "goal",
      matchId: sf,
      side: "home",
      delta: 1,
      clientId: "own-a-0001",
    });
    await helperCommand(token, {
      type: "goal",
      matchId: sf,
      side: "away",
      delta: 1,
      clientId: "phone-b-0001",
    });
    const res = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      after: ["own-a-0001", "own-a-0001"],
    });
    expect(await outcome(res)).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("lets only one of two corrections of the same link with the same version win", async () => {
    const { token, sf, seen } = await levelSemifinal("fix2-two-own");
    const first = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      clientId: "pens-first-01",
    });
    expect(first.status).toBe(200);
    const second = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 5, away: 3 },
      expectedVersion: seen.version,
      clientId: "pens-second-01",
    });
    expect(await outcome(second)).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("does not let an organiser's after excuse its own rank override on another subject", async () => {
    // `after` is meant for the sender's earlier entries of the same match. A rank override is
    // no entry of the match, yet it changes who plays it.
    const { cookie, sf, seen } = await levelSemifinal("fix2-admin-after");
    const slug = "fix2-admin-after";
    const override = await run(cookie, slug, {
      type: "setRankOverride",
      groupId: "B",
      teamId: "b3",
      rank: 2,
      reason: "Fehler im Spielbericht",
      clientId: "admin-override-1",
    });
    expect(override.status).toBe(200);
    const stale = await command(cookie, slug, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      after: ["admin-override-1"],
    });
    expect(await outcome(stale)).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });
});

describe("review m4-fix2: future versions", () => {
  it("refuses a future expectedVersion on every organiser command", async () => {
    const { cookie } = await signInAs();
    const slug = "fix2-future-all";
    const { linkId } = await setUpCup(cookie, slug);
    const { version } = await adminState(cookie, slug);
    const v = version + 1;
    const commands: Record<string, unknown>[] = [
      { type: "updateSettings", settings: baseSettings },
      { type: "setTeams", teams: [{ id: "a1", name: "FC a1" }] },
      { type: "drawLots" },
      {
        type: "setRankOverride",
        groupId: "A",
        teamId: "a1",
        rank: 1,
        reason: "x",
      },
      { type: "setShootout", groupId: "A", teamIds: null },
      { type: "clearStage", stageId: "finals" },
      {
        type: "replaceFinalRound",
        sourceStageId: "groups",
        round: { kind: "none" },
      },
      { type: "generateGroupSchedule", stageId: "groups" },
      {
        type: "updateDetails",
        name: "FC Example Cup",
        date: "2027-01-09",
        venue: null,
        sponsor: null,
        hideRanking: false,
      },
      { type: "setVisibility", visibility: "public" },
      { type: "rotateHelperLink", label: "Feld 9" },
      { type: "revokeHelperLink", linkId },
      { type: "setScore", matchId: "A-r1-1", score: { home: 1, away: 0 } },
    ];
    const results = [];
    for (const cmd of commands) {
      const res = await command(cookie, slug, { ...cmd, expectedVersion: v });
      results.push({ type: cmd.type, ...(await outcome(res)) });
    }
    expect(results.filter((r) => r.status !== 409 || r.code !== "versionConflict")).toEqual([]);
    expect((await adminState(cookie, slug)).version).toBe(version);
  });
});

describe("review m4-fix2: undo", () => {
  it("lets a helper undo its own newest goal in the normal flow", async () => {
    const { cookie } = await signInAs();
    const slug = "fix2-undo-own";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    await helperCommand(token, {
      type: "goal",
      matchId,
      side: "home",
      delta: 1,
    });
    const last = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId,
        side: "away",
        delta: 1,
      }),
    );
    // An organiser change that counts as a participant change, between the goal and the undo.
    await run(cookie, slug, {
      type: "setShootout",
      groupId: "B",
      teamIds: ["b1", "b2"],
    });
    const undo = await helperCommand(token, {
      type: "undo",
      matchId,
      entryVersion: last.version,
    });
    expect(undo.status).toBe(200);
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    expect(m?.score).toEqual({ home: 1, away: 0 });
  });

  it("does not let one phone undo a later goal of another phone on the same link", async () => {
    const { cookie } = await signInAs();
    const slug = "fix2-undo-phones";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    // Phone A enters a home goal; phone B, on the same link, an away goal.
    const mine = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId,
        side: "home",
        delta: 1,
      }),
    );
    await helperCommand(token, {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
    });
    // Phone A takes back the entry it knows.
    const undo = await helperCommand(token, {
      type: "undo",
      matchId,
      entryVersion: mine.version,
    });
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    // Either refused as stale, or phone A's own home goal is taken back; never phone B's goal.
    expect({ status: undo.status, score: m?.score }).toEqual({
      status: 409,
      score: { home: 1, away: 1 },
    });
  });
});

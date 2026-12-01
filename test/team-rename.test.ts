import { describe, expect, it } from "vitest";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, type CupTeam, json, setUpCup, signInAs } from "./helpers/api";

/**
 * A team is its id. Renaming it after the plan exists keeps every group slot, match, result and
 * rank. The ids below are what the organiser page made from the names before ids stopped
 * following names, so these tests also cover tournaments stored by that version.
 */
const TEAMS: CupTeam[] = [
  { id: "sv-musterdorf", name: "SV Musterdorf" },
  { id: "fc-example", name: "FC Example" },
  { id: "sc-beispiel", name: "SC Beispiel" },
  { id: "fc-nordhang", name: "FC Nordhang" },
  { id: "usv-talblick", name: "USV Talblick" },
  { id: "sk-am-see", name: "SK am See" },
];

interface Answer {
  ok: boolean;
  code?: string;
  version: number;
}

const helper = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

async function publicState(slug: string): Promise<PublicSnapshot> {
  return json<PublicSnapshot>(await call(`/api/v1/tournaments/${slug}`));
}

/** A cup in play: one result in group B, one live match, and the plan public. */
async function cupInPlay(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug, { teams: TEAMS });
  const send = async (cmd: Record<string, unknown>) => {
    const { version } = await adminState(cookie, slug);
    return command(cookie, slug, { ...cmd, expectedVersion: version });
  };
  expect((await send({ type: "setVisibility", visibility: "public" })).status).toBe(200);
  const groupB = (await adminState(cookie, slug)).state.matches.filter((m) => m.groupId === "B");
  const [finished, live] = groupB;
  if (!finished || !live) throw new Error("group B needs two matches");
  for (const body of [
    { type: "startMatch", matchId: finished.id },
    { type: "goal", matchId: finished.id, side: "home", delta: 1 },
    { type: "goal", matchId: finished.id, side: "home", delta: 1 },
    { type: "goal", matchId: finished.id, side: "away", delta: 1 },
    { type: "finishMatch", matchId: finished.id },
    { type: "startMatch", matchId: live.id },
    { type: "goal", matchId: live.id, side: "away", delta: 1 },
  ]) {
    expect((await helper(token, body)).status).toBe(200);
  }
  return { cookie, token, send, finished: finished.id, live: live.id };
}

describe("rename a team", () => {
  it("rename a team after the plan is generated keeps its matches and results", async () => {
    const slug = "rename-keeps";
    const { cookie, send, finished, live } = await cupInPlay(slug);
    const before = await adminState(cookie, slug);
    const tableBefore = before.groups.find((g) => g.id === "B")?.table.rows;

    const res = await send({
      type: "renameTeam",
      teamId: "fc-nordhang",
      name: "FC Nordberg",
      shortName: "FCN",
    });
    expect(res.status, await res.clone().text()).toBe(200);

    const after = await adminState(cookie, slug);
    expect(after.state.teams.find((t) => t.id === "fc-nordhang")).toEqual({
      id: "fc-nordhang",
      name: "FC Nordberg",
      shortName: "FCN",
    });
    expect(after.state.teams.map((t) => t.id)).toEqual(TEAMS.map((t) => t.id));
    expect(after.state.groups).toEqual(before.state.groups);
    expect(after.state.matches).toEqual(before.state.matches);
    expect(after.groups.find((g) => g.id === "B")?.table.rows).toEqual(tableBefore);
    expect(after.issues.filter((i) => i.severity === "error")).toEqual([]);

    const plan = await publicState(slug);
    expect(plan.teams.find((t) => t.id === "fc-nordhang")).toEqual({
      id: "fc-nordhang",
      name: "FC Nordberg",
      shortName: "FCN",
    });
    expect(JSON.stringify(plan)).not.toContain("FC Nordhang");
    const byId = new Map(plan.matches.map((m) => [m.id, m]));
    expect(byId.get(finished)).toMatchObject({ status: "final", score: { home: 2, away: 1 } });
    expect(byId.get(live)).toMatchObject({ status: "live", score: { home: 0, away: 1 } });
    expect(plan.live).toContain(live);
  });

  it("goes through while helpers enter goals in other matches", async () => {
    const slug = "rename-while-live";
    const { cookie, token, live } = await cupInPlay(slug);
    const seen = (await adminState(cookie, slug)).version;
    expect(
      (await helper(token, { type: "goal", matchId: live, side: "home", delta: 1 })).status,
    ).toBe(200);

    const res = await command(cookie, slug, {
      type: "renameTeam",
      expectedVersion: seen,
      teamId: "sv-musterdorf",
      name: "SV Musterdorf 1b",
      shortName: null,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await adminState(cookie, slug);
    expect(after.state.teams.find((t) => t.id === "sv-musterdorf")?.name).toBe("SV Musterdorf 1b");
    expect(after.state.matches.find((m) => m.id === live)?.score).toEqual({ home: 1, away: 1 });
  });

  it("does not count as a change of who plays: a correction from before it still applies", async () => {
    const slug = "rename-neutral";
    const { cookie, token, send, finished } = await cupInPlay(slug);
    const seen = (await adminState(cookie, slug)).version;
    expect(
      (
        await send({
          type: "renameTeam",
          teamId: "fc-nordhang",
          name: "FC Nordberg",
          shortName: null,
        })
      ).status,
    ).toBe(200);

    const res = await helper(token, {
      type: "setScore",
      matchId: finished,
      score: { home: 3, away: 1 },
      expectedVersion: seen,
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it("refuses a name another team has, whatever the case", async () => {
    const slug = "rename-duplicate";
    const { send } = await cupInPlay(slug);
    const res = await send({
      type: "renameTeam",
      teamId: "fc-nordhang",
      name: " fc example ",
      shortName: null,
    });
    expect(res.status).toBe(422);
    expect((await json<Answer>(res)).code).toBe("duplicateTeamName");
  });

  it("refuses a rename that missed another rename of the same team", async () => {
    const slug = "rename-stale";
    const { cookie, send } = await cupInPlay(slug);
    const seen = (await adminState(cookie, slug)).version;
    expect(
      (
        await send({
          type: "renameTeam",
          teamId: "fc-nordhang",
          name: "FC Nordberg",
          shortName: null,
        })
      ).status,
    ).toBe(200);

    const res = await command(cookie, slug, {
      type: "renameTeam",
      expectedVersion: seen,
      teamId: "fc-nordhang",
      name: "FC Nordtal",
      shortName: null,
    });
    expect(res.status).toBe(409);
    expect((await json<Answer>(res)).code).toBe("versionConflict");
  });
});

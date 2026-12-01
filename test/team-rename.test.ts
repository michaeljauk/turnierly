import { describe, expect, it, vi } from "vitest";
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

  it("refuses a rename that missed a replaced team list", async () => {
    const slug = "rename-after-set-teams";
    const { cookie } = await signInAs();
    await setUpCup(cookie, slug, { teams: TEAMS });
    const seen = await adminState(cookie, slug);
    const replaced = await command(cookie, slug, {
      type: "setTeams",
      expectedVersion: seen.version,
      teams: seen.state.teams.map((t) =>
        t.id === "fc-example" ? { ...t, name: "Anderer Name" } : t,
      ),
    });
    expect(replaced.status, await replaced.clone().text()).toBe(200);
    const stale = await command(cookie, slug, {
      type: "renameTeam",
      expectedVersion: seen.version,
      teamId: "fc-example",
      name: "Mein Name",
      shortName: null,
    });
    expect(stale.status).toBe(409);
    const names = (await adminState(cookie, slug)).state.teams.map((t) => t.name);
    expect(names).toContain("Anderer Name");
    expect(names).not.toContain("Mein Name");
  });

  it("accepts a rename that missed a rename of another team", async () => {
    const slug = "rename-other-team";
    const { cookie, send } = await cupInPlay(slug);
    const seen = (await adminState(cookie, slug)).version;
    expect(
      (
        await send({
          type: "renameTeam",
          teamId: "sv-musterdorf",
          name: "SV Musterdorf 1b",
          shortName: null,
        })
      ).status,
    ).toBe(200);

    const res = await command(cookie, slug, {
      type: "renameTeam",
      expectedVersion: seen,
      teamId: "fc-nordhang",
      name: "FC Nordberg",
      shortName: null,
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it("does not take back another organiser's later rename of the same team", async () => {
    const slug = "rename-undo-conflict";
    const { cookie } = await cupInPlay(slug);
    const rename = async (name: string, expectedVersion: number) =>
      command(cookie, slug, {
        type: "renameTeam",
        expectedVersion,
        teamId: "fc-nordhang",
        name,
        shortName: null,
      });
    const first = await rename("FC Nordberg", (await adminState(cookie, slug)).version);
    expect(first.status).toBe(200);
    const renamed = (await json<Answer>(first)).version;

    const other = await rename("FC Nordtal", renamed);
    expect(other.status).toBe(200);

    // The undo of the first rename carries the version that rename returned.
    const undo = await rename("FC Nordhang", renamed);
    expect(undo.status).toBe(409);
    expect((await json<Answer>(undo)).code).toBe("versionConflict");
    const stored = (await adminState(cookie, slug)).state.teams.find((t) => t.id === "fc-nordhang");
    expect(stored?.name).toBe("FC Nordtal");
  });

  it("answers a rename that missed a change with a version the page has not seen", async () => {
    const slug = "rename-answer-gap";
    const { cookie, token, live } = await cupInPlay(slug);
    const seen = (await adminState(cookie, slug)).version;
    expect(
      (await helper(token, { type: "goal", matchId: live, side: "home", delta: 1 })).status,
    ).toBe(200);
    const res = await command(cookie, slug, {
      type: "renameTeam",
      expectedVersion: seen,
      teamId: "fc-nordhang",
      name: "FC Nordberg",
      shortName: null,
    });
    const answer = await json<Answer & { snapshot: Record<string, unknown> }>(res);
    expect(answer.version).toBeGreaterThan(seen + 1);
    // The answer holds the public snapshot: no organiser state to adopt.
    expect(answer.snapshot).not.toHaveProperty("state");
  });

  it.each(
    [
      ["a double space", "FC  Example"],
      ["a no-break space", "FC\u00a0Example"],
      ["a zero-width space", "FC Exam\u200bple"],
      ["fullwidth letters", "ＦＣ Example"],
      ["another case and outer spaces", "  fc EXAMPLE "],
    ].map(([what, name], n) => [what, name, n] as const),
  )("refuses %s of a name another team has", async (_what, name, n) => {
    const { send } = await cupInPlay(`rename-lookalike-${n}`);
    const res = await send({ type: "renameTeam", teamId: "fc-nordhang", name, shortName: null });
    expect(res.status).toBe(422);
    expect((await json<Answer>(res)).code).toBe("duplicateTeamName");
  });

  it("stores the cleaned name", async () => {
    const slug = "rename-cleaned";
    const { cookie, send } = await cupInPlay(slug);
    const res = await send({
      type: "renameTeam",
      teamId: "fc-nordhang",
      name: "  FC\u00a0\u00a0Nord\u200bberg ",
      shortName: " F\u00a0N ",
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const stored = (await adminState(cookie, slug)).state.teams.find((t) => t.id === "fc-nordhang");
    expect(stored).toEqual({ id: "fc-nordhang", name: "FC Nordberg", shortName: "F N" });
  });

  it("refuses a name that is empty once it is cleaned", async () => {
    const { send } = await cupInPlay("rename-empty");
    const res = await send({
      type: "renameTeam",
      teamId: "fc-nordhang",
      name: " \u200b\u00a0 ",
      shortName: null,
    });
    expect(res.status).toBe(400);
    expect((await json<Answer>(res)).code).toBe("badRequest");
  });

  it("refuses a helper link", async () => {
    const { token, cookie } = await cupInPlay("rename-helper");
    const res = await helper(token, {
      type: "renameTeam",
      expectedVersion: (await adminState(cookie, "rename-helper")).version,
      teamId: "fc-nordhang",
      name: "FC Nordberg",
      shortName: null,
    });
    expect(res.status).toBe(403);
    expect((await json<Answer>(res)).code).toBe("forbidden");
    const stored = (await adminState(cookie, "rename-helper")).state.teams;
    expect(stored.find((t) => t.id === "fc-nordhang")?.name).toBe("FC Nordhang");
  });

  it("refuses a request without a session", async () => {
    const { cookie } = await cupInPlay("rename-signed-out");
    const res = await call("/api/v1/admin/tournaments/rename-signed-out/commands", {
      body: {
        type: "renameTeam",
        expectedVersion: (await adminState(cookie, "rename-signed-out")).version,
        teamId: "fc-nordhang",
        name: "FC Nordberg",
        shortName: null,
      },
    });
    expect(res.status).toBe(401);
    expect((await json<Answer>(res)).code).toBe("signedOut");
  });
});

describe("log of refused requests", () => {
  it("does not log routine refusals such as a version conflict or a duplicate name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { cookie, send } = await cupInPlay("rename-quiet-log");
      const stale = await command(cookie, "rename-quiet-log", {
        type: "renameTeam",
        expectedVersion: 1,
        teamId: "fc-nordhang",
        name: "FC Nordberg",
        shortName: null,
      });
      expect(stale.status).toBe(409);
      const duplicate = await send({
        type: "renameTeam",
        teamId: "fc-nordhang",
        name: "FC Example",
        shortName: null,
      });
      expect(duplicate.status).toBe(422);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

/**
 * Room changes for the UI: tournament details (name, date, venue, sponsor, hidden ranking),
 * client ids for the helper's offline queue, follow-up groups and clearing a stage.
 */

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

/**
 * Plays every group match 2:0 for the team with the lower id, through the helper link, so no
 * rank ties.
 */
async function playGroups(cookie: string, slug: string, token: string): Promise<void> {
  const state = await adminState(cookie, slug);
  for (const m of state.state.matches.filter((x) => x.groupId !== undefined)) {
    const homeId = m.home.kind === "team" ? m.home.teamId : "";
    const awayId = m.away.kind === "team" ? m.away.teamId : "";
    const side = homeId < awayId ? "home" : "away";
    expect((await helperCommand(token, { type: "startMatch", matchId: m.id })).status).toBe(200);
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    expect((await helperCommand(token, { type: "finishMatch", matchId: m.id })).status).toBe(200);
  }
}

/** Sends an organiser command with the current version and expects success. */
async function run(cookie: string, slug: string, cmd: Record<string, unknown>): Promise<Answer> {
  const { version } = await adminState(cookie, slug);
  const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
  const body = await json<Answer>(res);
  if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
  return body;
}

/** Every ranking field of a public snapshot is empty. */
function expectNoRanking(snapshot: PublicSnapshot): void {
  expect(snapshot.tournament.hideRanking).toBe(true);
  expect(snapshot.groups.length).toBeGreaterThan(0);
  for (const g of snapshot.groups) {
    expect(g.table.rows).toEqual([]);
    expect(g.liveTable).toBeNull();
    expect(g.shootout).toBeNull();
  }
  expect(snapshot.finalRanking.rows).toEqual([]);
}

describe("tournament details", () => {
  it("updates name, date, venue and sponsor in the room and the registry", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "details-cup");
    await run(cookie, "details-cup", {
      type: "updateDetails",
      name: "FC Example Hallencup",
      date: "2027-01-10",
      venue: "Sporthalle Example",
      sponsor: { name: "SV Sample Bau", logoUrl: "https://example.org/logo.svg" },
      hideRanking: false,
    });
    const state = await adminState(cookie, "details-cup");
    expect(state.tournament).toMatchObject({
      name: "FC Example Hallencup",
      date: "2027-01-10",
      venue: "Sporthalle Example",
      sponsor: { name: "SV Sample Bau", logoUrl: "https://example.org/logo.svg" },
      hideRanking: false,
    });
    const row = await env.DB.prepare(
      "SELECT name, starts_on, venue FROM tournaments WHERE slug = 'details-cup'",
    ).first();
    expect(row).toEqual({
      name: "FC Example Hallencup",
      starts_on: "2027-01-10",
      venue: "Sporthalle Example",
    });
  });

  it("refuses a logo that is not https", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "logo-cup");
    const res = await command(cookie, "logo-cup", {
      type: "updateDetails",
      expectedVersion: version,
      name: "FC Example Cup",
      date: "2027-01-09",
      venue: null,
      sponsor: { name: "Union Demo", logoUrl: "javascript:alert(1)" },
      hideRanking: false,
    });
    expect(res.status).toBe(400);
  });

  it("starts with no sponsor and a visible ranking", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "plain-cup");
    const state = await adminState(cookie, "plain-cup");
    expect(state.tournament.sponsor).toBeNull();
    expect(state.tournament.hideRanking).toBe(false);
  });
});

describe("hidden ranking", () => {
  it("leaves tables and the final ranking out of the public API, helper state and socket", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "youth-cup");
    await playGroups(cookie, "youth-cup", token);
    // A running match gives a live table, which must be hidden too.
    const state = await adminState(cookie, "youth-cup");
    const semi = state.matches.find((m) => m.id === "finals-sf1");
    expect(semi?.home.kind).toBe("team");
    await helperCommand(token, { type: "startMatch", matchId: "finals-sf1" });
    await run(cookie, "youth-cup", { type: "setVisibility", visibility: "public" });
    await run(cookie, "youth-cup", {
      type: "updateDetails",
      name: "FC Example Youth Cup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: true,
    });

    const publicSnapshot = await json<PublicSnapshot>(await call("/api/v1/tournaments/youth-cup"));
    expectNoRanking(publicSnapshot);
    // Results stay public.
    expect(publicSnapshot.matches.filter((m) => m.status === "final").length).toBeGreaterThan(0);

    expectNoRanking(await json<PublicSnapshot>(await call(`/api/v1/helper/${token}/state`)));

    const answer = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId: "finals-sf1",
        side: "home",
        delta: 1,
      }),
    );
    expectNoRanking(answer.snapshot);

    const res = await call("/api/v1/tournaments/youth-cup/ws", {
      headers: { upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket as WebSocket;
    const first = new Promise<string>((resolve) =>
      ws.addEventListener("message", (event) => resolve(String(event.data))),
    );
    ws.accept();
    const message = JSON.parse(await first) as { snapshot: PublicSnapshot };
    expectNoRanking(message.snapshot);
    ws.close();

    // Organisers still see everything.
    const admin = await adminState(cookie, "youth-cup");
    expect(admin.tournament.hideRanking).toBe(true);
    expect(admin.groups.every((g) => g.table.rows.length > 0)).toBe(true);
    expect(admin.finalRanking.rows.length).toBeGreaterThan(0);
  });
});

describe("client ids", () => {
  it("runs a resent goal once", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "queue-cup");
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = { type: "goal", matchId, side: "home", delta: 1, clientId: "queued-0001" };
    const first = await json<Answer>(await helperCommand(token, goal));
    expect(first.changed).toBe(true);
    const again = await json<Answer>(await helperCommand(token, goal));
    expect(again).toMatchObject({ ok: true, changed: false, version: first.version });
    expect(again.data).toEqual({ duplicate: true, version: first.version });
    const other = await json<Answer>(
      await helperCommand(token, { ...goal, clientId: "queued-0002" }),
    );
    expect(other.version).toBe(first.version + 1);
    const state = await adminState(cookie, "queue-cup");
    expect(state.matches.find((m) => m.id === matchId)?.score).toEqual({ home: 2, away: 0 });
  });

  it("does not remember a refused command", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "queue-refused");
    const goal = {
      type: "goal",
      matchId: "A-r1-1",
      side: "home",
      delta: 1,
      clientId: "early-goal-1",
    };
    // The match has not started: refused, and the id stays free.
    expect((await helperCommand(token, goal)).status).toBe(409);
    await helperCommand(token, { type: "startMatch", matchId: "A-r1-1" });
    const res = await json<Answer>(await helperCommand(token, goal));
    expect(res.changed).toBe(true);
  });

  it("refuses a malformed client id", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "queue-bad");
    await helperCommand(token, { type: "startMatch", matchId: "A-r1-1" });
    const res = await helperCommand(token, {
      type: "goal",
      matchId: "A-r1-1",
      side: "home",
      delta: 1,
      clientId: "x",
    });
    expect(res.status).toBe(400);
  });
});

describe("follow-up groups and clearing a stage", () => {
  it("feeds a final round group from the group ranks and clears a stage", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "round-cup");
    await run(cookie, "round-cup", { type: "clearStage", stageId: "finals" });
    let state = await adminState(cookie, "round-cup");
    expect(state.matches.some((m) => m.stageId === "finals")).toBe(false);
    await run(cookie, "round-cup", {
      type: "setStages",
      stages: [
        ...state.state.stages.filter((s) => s.id === "groups"),
        { id: "round2", kind: "group", order: 2, matchMinutes: 10, pauseMinutes: 5, fields: 1 },
      ],
    });
    await run(cookie, "round-cup", {
      type: "setFollowUpGroups",
      stageId: "round2",
      sourceStageId: "groups",
      ranks: [1, 2],
      names: ["Finalrunde"],
      placesFrom: 1,
    });
    await run(cookie, "round-cup", { type: "generateGroupSchedule", stageId: "round2" });
    state = await adminState(cookie, "round-cup");
    const group = state.state.groups.find((g) => g.stageId === "round2");
    expect(group?.placesFrom).toBe(1);
    expect(group?.entrants).toEqual([
      { kind: "groupRank", groupId: "A", rank: 1 },
      { kind: "groupRank", groupId: "B", rank: 1 },
      { kind: "groupRank", groupId: "A", rank: 2 },
      { kind: "groupRank", groupId: "B", rank: 2 },
    ]);
    expect(state.matches.filter((m) => m.stageId === "round2")).toHaveLength(6);
  });

  it("refuses to clear a stage whose matches started", async () => {
    const { cookie } = await signInAs();
    const { token, version } = await setUpCup(cookie, "clear-started");
    await helperCommand(token, { type: "startMatch", matchId: "A-r1-1" });
    const res = await command(cookie, "clear-started", {
      type: "clearStage",
      stageId: "groups",
      expectedVersion: version + 1,
    });
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe("stageStarted");
  });
});

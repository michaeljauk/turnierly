/**
 * Cold review of the m4 fix round (uncommitted on top of c45102d). Each test states an
 * invariant that the fix round breaks.
 */
import { describe, expect, it } from "vitest";
import { queueEntry, requestBody, safeNextPath } from "../public/js/policy.js";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";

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

async function run(cookie: string, slug: string, cmd: Record<string, unknown>): Promise<Answer> {
  const { version } = await adminState(cookie, slug);
  const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
  const body = await json<Answer>(res);
  if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
  return body;
}

/**
 * Plays every match of stage "groups" 2:0. `prefer` lists team ids best first; the better
 * team of each pairing wins.
 */
async function playGroups(cookie: string, slug: string, token: string, prefer: string[]) {
  const state = await adminState(cookie, slug);
  for (const m of state.state.matches.filter((x) => x.stageId === "groups")) {
    const homeId = m.home.kind === "team" ? m.home.teamId : "";
    const awayId = m.away.kind === "team" ? m.away.teamId : "";
    const side = prefer.indexOf(homeId) < prefer.indexOf(awayId) ? "home" : "away";
    expect((await helperCommand(token, { type: "startMatch", matchId: m.id })).status).toBe(200);
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    expect((await helperCommand(token, { type: "finishMatch", matchId: m.id })).status).toBe(200);
  }
}

describe("review m4-fix: login redirect", () => {
  it("never returns a protocol-relative path (dot segments collapse to //host)", () => {
    // URLSearchParams.get() of ?next=/.//evil.example and friends. The URL parser removes the
    // dot segment and keeps the empty one, so pathname is "//evil.example": location.href then
    // goes to https://evil.example/.
    for (const next of [
      "/.//evil.example",
      "/%2e//evil.example",
      "/..//evil.example",
      "/a/..//evil.example",
      "/x/../\\evil.example",
    ]) {
      const path = safeNextPath(next, ORIGIN);
      const target = path === null ? null : new URL(path, ORIGIN).origin;
      expect({ next, target }).toEqual({
        next,
        target: path === null ? null : ORIGIN,
      });
    }
  });
});

describe("review m4-fix: offline queue", () => {
  it("does not let a raised expectedVersion overwrite an organiser correction", async () => {
    const { cookie } = await signInAs();
    const slug = "fix-raise";
    const { token } = await setUpCup(cookie, slug);
    await playGroups(cookie, slug, token, ["a1", "a2", "a3", "b1", "b2", "b3"]);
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
    // The helper's phone goes offline at 1:1 and queues, as helper.js enqueue() does:
    // a goal by mistake, its correction, then the penalties with `expectedVersion: snapshot.version`.
    // Each entry carries `after`: the client ids of the entries of its match queued before it.
    // queueEntry() and requestBody() are the functions helper.js uses.
    type Command = Record<string, unknown> & { matchId: string };
    let queue: ReturnType<typeof queueEntry<Command>>[] = [];
    const enqueue = (clientId: string, cmd: Command) => {
      queue = [...queue, queueEntry(queue, clientId, cmd)];
    };
    enqueue("raise-0001", { type: "goal", matchId: sf, side: "home", delta: 1 });
    enqueue("raise-0002", { type: "goal", matchId: sf, side: "home", delta: -1 });
    enqueue("raise-0003", {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
    });
    expect(queue[2]?.after).toEqual(["raise-0001", "raise-0002"]);
    // Meanwhile the organiser enters the official shoot-out from the referee sheet.
    const official = await run(cookie, slug, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 5, away: 4 },
    });
    expect(official.version).toBeGreaterThan(seen.version);
    // Back online: flush() sends in order, each entry with its client id and `after`. The fix
    // round's advanceQueued() (raise expectedVersion after each own success) is gone.
    let last: Response | undefined;
    for (const entry of queue) {
      last = await helperCommand(token, requestBody(entry, entry.command));
      expect(last.status === 200 || entry.command.type === "setPenalties").toBe(true);
    }
    // The penalties were entered on 1:1 at `seen.version`, before the organiser's correction.
    expect({
      status: last?.status,
      code: (await json(last as Response)).code,
    }).toEqual({
      status: 409,
      code: "versionConflict",
    });
    const match = (await adminState(cookie, slug)).state.matches.find((m) => m.id === sf);
    expect(match?.penalties).toEqual({ home: 5, away: 4 });
  });
});

describe("review m4-fix: per-match version check", () => {
  it("refuses an expectedVersion from the future", async () => {
    const { cookie } = await signInAs();
    const slug = "fix-future";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    await run(cookie, slug, {
      type: "setScore",
      matchId,
      score: { home: 3, away: 0 },
    });
    const { version } = await adminState(cookie, slug);
    // Before the fix round any expectedVersion other than the current one was a conflict.
    const res = await helperCommand(token, {
      type: "setScore",
      matchId,
      score: { home: 0, away: 0 },
      expectedVersion: version + 1000,
    });
    expect({ status: res.status, code: (await json(res)).code }).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });
});

describe("review m4-fix: hidden ranking", () => {
  /** Public round-2 plan of a cup whose group A ends in the order `groupA`. */
  async function round2(slug: string, groupA: string[]) {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, slug);
    await run(cookie, slug, {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: {
        kind: "followUp",
        matchMinutes: 10,
        pauseMinutes: 5,
        fields: 1,
        ranks: [1, 2],
        names: ["Finalrunde"],
        placesFrom: 1,
      },
    });
    await run(cookie, slug, {
      type: "updateDetails",
      name: "FC Example Jugendcup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: true,
    });
    await run(cookie, slug, { type: "setVisibility", visibility: "public" });
    await playGroups(cookie, slug, token, [...groupA, "b1", "b2", "b3"]);
    const snap = await json<PublicSnapshot>(await call(`/api/v1/tournaments/${slug}`));
    expect(snap.tournament.hideRanking).toBe(true);
    const team = (p: PublicSnapshot["matches"][number]["home"]) =>
      p.kind === "team" ? p.teamId : "?";
    return {
      entrants: snap.groups
        .filter((g) => g.stageId === "round2")
        .map((g) => g.entrants.map((p) => (p.kind === "team" ? p.teamId : "?"))),
      matches: snap.matches
        .filter((m) => m.stageId === "round2")
        .map((m) => `${m.id}: ${team(m.home)}-${team(m.away)}`),
      tables: snap.groups.map((g) => ({
        rows: g.table.rows.length,
        live: g.liveTable !== null,
        shootout: g.shootout !== null,
      })),
      finalRows: snap.finalRanking.rows.length,
    };
  }

  // Decision (orchestrator, 2026-11-28, open to change by the owner): a hidden ranking hides
  // tables, live tables, shoot-out orders and the final ranking. It does not hide who plays in
  // later rounds: the plan must tell teams where to play, and results are public anyway. This
  // test replaces "shows the same public round-2 plan whichever of two qualifiers won the group".
  it("shows the round-2 pairings but no tables while the ranking is hidden", async () => {
    const first = await round2("hidden-a1", ["a1", "a2", "a3"]);
    const second = await round2("hidden-a2", ["a2", "a1", "a3"]);
    // Same qualifiers, and the name-sorted entrants are equal.
    expect(second.entrants).toEqual(first.entrants);
    // The plan was made for 1A, 1B, 2A, 2B: round2-g1-r1-1 is 1A against 2B. The pairings name
    // the decided teams, so they differ with the group winner.
    expect(first.matches.length).toBeGreaterThan(0);
    expect(first.matches.every((m) => !m.includes("?"))).toBe(true);
    expect(second.matches).not.toEqual(first.matches);
    // No ranking in any group, and no final ranking.
    for (const tables of [first.tables, second.tables]) {
      expect(tables.length).toBeGreaterThan(0);
      expect(tables.every((g) => g.rows === 0 && !g.live && !g.shootout)).toBe(true);
    }
    expect([first.finalRows, second.finalRows]).toEqual([0, 0]);
  });

  it("sorts the entrants of a rank-fed group by name while the ranking is hidden", async () => {
    // Group A ends a2, a1, a3; group B b1, b2, b3. Rank order would be a2, b1, a1, b2.
    const { entrants } = await round2("hidden-sort", ["a2", "a1", "a3"]);
    // Team names are "FC <id>", so name order is a1, a2, b1, b2.
    expect(entrants).toEqual([["a1", "a2", "b1", "b2"]]);
  });
});

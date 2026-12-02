/**
 * Fixes after the milestone 4 review: login redirect, the helper queue rules, duplicates with
 * their version, per-match corrections and an atomic change of the final round.
 */
import { describe, expect, it, vi } from "vitest";
import {
  countsAsServerError,
  earlierEntries,
  MAX_AFTER,
  MAX_SERVER_TRIES,
  nextSendable,
  queueOutcome,
  retryDelay,
  safeNextPath,
} from "../public/js/policy.js";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, helperTokenOf, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";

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

/** Plays every group match 2:0 for the team with the lower id. */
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

describe("login redirect", () => {
  const next = (query: string) => new URLSearchParams(query).get("next");

  it("keeps a path of this site, with query and hash", () => {
    expect(safeNextPath("/admin/t/cup?step=teams#top", ORIGIN)).toBe("/admin/t/cup?step=teams#top");
    expect(safeNextPath(next("next=%2Fadmin%3Flang%3Den"), ORIGIN)).toBe("/admin?lang=en");
  });

  it("refuses every target on another host", () => {
    for (const query of [
      "next=/%5Cevil.example",
      "next=/%09/evil.example",
      "next=//evil",
      "next=https://evil",
      "next=%2F%2Fevil.example",
      "next=javascript:alert(1)",
    ]) {
      expect({ query, path: safeNextPath(next(query), ORIGIN) }).toEqual({ query, path: null });
    }
    // The raw values as the browser reads them from the query.
    for (const raw of ["/\\evil.example", "/\t/evil.example", "//evil", "https://evil"]) {
      expect(safeNextPath(raw, ORIGIN)).toBeNull();
    }
    // Dot segments collapse to a path that starts with "//", which a browser reads as a host.
    for (const raw of [
      "/.//evil.example",
      "/%2e//evil.example",
      "/..//evil.example",
      "/a/..//evil.example",
      "/x/../\\evil.example",
      "/%2F/evil.example",
      "/%5C/evil.example",
    ]) {
      expect({ raw, path: safeNextPath(raw, ORIGIN) }).toEqual({ raw, path: null });
    }
    // Dot segments that leave a normal path are fine.
    expect(safeNextPath("/admin/./t/../t/cup", ORIGIN)).toBe("/admin/t/cup");
    expect(safeNextPath(null, ORIGIN)).toBeNull();
    expect(safeNextPath("", ORIGIN)).toBeNull();
  });
});

describe("helper queue rules", () => {
  it("keeps entries on transient answers and drops them only on a final refusal", () => {
    expect(queueOutcome(200, undefined)).toBe("sent");
    for (const [status, code] of [
      [0, "network"],
      [500, "internal"],
      [503, "stateInvalid"],
      [409, "stateInvalid"],
      [429, undefined],
      [408, undefined],
    ] as const) {
      expect({ status, code, outcome: queueOutcome(status, code) }).toMatchObject({
        outcome: "retry",
      });
    }
    expect(queueOutcome(404, "linkInvalid")).toBe("linkGone");
    expect(queueOutcome(403, "linkRevoked")).toBe("linkGone");
    for (const [status, code] of [
      [409, "versionConflict"],
      [409, "matchNotLive"],
      [409, "matchFinal"],
      [409, "undoStale"],
      [409, "notYourEntry"],
      [409, "needsPenalties"],
      [404, "unknownMatch"],
      [422, "invalidState"],
      [422, "scoreOutOfRange"],
      [400, "badRequest"],
      [403, "forbidden"],
    ] as const) {
      expect({ status, code, outcome: queueOutcome(status, code) }).toMatchObject({
        outcome: "refused",
      });
    }
  });

  it("counts only server errors toward giving up an entry", () => {
    expect(MAX_SERVER_TRIES).toBe(8);
    expect(countsAsServerError(500, "internal")).toBe(true);
    expect(countsAsServerError(502, undefined)).toBe(true);
    // The organiser repairs the tournament: keep trying.
    expect(countsAsServerError(503, "stateInvalid")).toBe(false);
    expect(countsAsServerError(409, "stateInvalid")).toBe(false);
    expect(countsAsServerError(0, "network")).toBe(false);
    expect(countsAsServerError(429, undefined)).toBe(false);
  });

  it("sends past an entry it gave up on, but keeps the order within its match", () => {
    const entry = (matchId: string, stuck = false) => ({ command: { matchId }, stuck });
    expect(nextSendable([])).toBe(-1);
    expect(nextSendable([entry("m1"), entry("m2")])).toBe(0);
    // m1 gave up: its later entry waits, m2 goes.
    expect(nextSendable([entry("m1", true), entry("m1"), entry("m2")])).toBe(2);
    expect(nextSendable([entry("m1", true), entry("m1")])).toBe(-1);
    expect(nextSendable([entry("m1"), entry("m1", true)])).toBe(0);
  });

  it("names the earlier entries of the same match, the newest at most", () => {
    const entry = (clientId: string, matchId: string) => ({ clientId, command: { matchId } });
    const queue = [entry("c-1", "m1"), entry("c-2", "m2"), entry("c-3", "m1")];
    expect(earlierEntries(queue, "m1")).toEqual(["c-1", "c-3"]);
    expect(earlierEntries(queue, "m3")).toEqual([]);
    const long = Array.from({ length: MAX_AFTER + 5 }, (_, i) => entry(`c-${i}`, "m1"));
    const after = earlierEntries(long, "m1");
    expect(after).toHaveLength(MAX_AFTER);
    expect(after[0]).toBe("c-5");
  });

  it("waits longer after each failed try, up to a minute", () => {
    const random = vi.spyOn(Math, "random");
    random.mockReturnValue(0);
    expect(retryDelay(0)).toBe(2000);
    expect(retryDelay(1)).toBe(4000);
    random.mockReturnValue(0.5);
    expect(retryDelay(3)).toBe(16_500);
    random.mockReturnValue(0.999);
    expect(retryDelay(20)).toBe(60_999);
    random.mockRestore();
  });
});

describe("duplicates", () => {
  it("answers a resend with the version the stored command got", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "dup-version");
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = { type: "goal", matchId, side: "home", delta: 1, clientId: "dup-goal-0001" };
    const first = await json<Answer>(await helperCommand(token, goal));
    await helperCommand(token, { type: "goal", matchId, side: "away", delta: 1 });
    const again = await json<Answer>(await helperCommand(token, goal));
    expect(again.changed).toBe(false);
    expect(again.version).toBe(first.version + 1);
    expect(again.data).toEqual({ duplicate: true, version: first.version });
  });

  it("still refuses an undo after another link's later entry", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "dup-undo-other");
    const second = await json<{ data: { linkId: string } }>(
      await command(cookie, "dup-undo-other", {
        type: "rotateHelperLink",
        expectedVersion: version,
        label: "Feld 2",
      }),
    );
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const mine = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 });
    await helperCommand(await helperTokenOf(cookie, "dup-undo-other", second.data.linkId), {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
    });
    const undo = await helperCommand(token, { type: "undo", matchId, entryVersion: mine.version });
    expect(undo.status).toBe(409);
    expect((await json(undo)).code).toBe("undoStale");
  });
});

describe("absolute corrections", () => {
  it("checks the version per match: an entry on another match is no conflict", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "per-match");
    await playGroups(cookie, "per-match", token);
    const sf = "finals-sf1";
    await helperCommand(token, { type: "startMatch", matchId: sf });
    await helperCommand(token, { type: "goal", matchId: sf, side: "home", delta: 1 });
    // The helper queues penalties with the version it saw: away scores first.
    const level = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId: sf, side: "away", delta: 1 }),
    );
    // Meanwhile a helper on the other field enters a goal in the other semifinal.
    await helperCommand(token, { type: "startMatch", matchId: "finals-sf2" });
    await helperCommand(token, { type: "goal", matchId: "finals-sf2", side: "home", delta: 1 });
    const penalties = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: level.version,
    });
    expect(penalties.status).toBe(200);
    const finish = await helperCommand(token, { type: "finishMatch", matchId: sf });
    expect(finish.status).toBe(200);
  });

  it("refuses a correction after someone else changed the same match", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "per-match-same");
    const matchId = "A-r1-1";
    const started = await json<Answer>(await helperCommand(token, { type: "startMatch", matchId }));
    const organiser = await run(cookie, "per-match-same", {
      type: "setScore",
      matchId,
      score: { home: 1, away: 1 },
    });
    expect(organiser.status).toBe(200);
    const stale = await helperCommand(token, {
      type: "setScore",
      matchId,
      score: { home: 2, away: 0 },
      expectedVersion: started.version,
    });
    expect(stale.status).toBe(409);
    expect((await json(stale)).code).toBe("versionConflict");
  });
});

describe("final round", () => {
  const finalsOf = (s: AdminSnapshot) => ({
    stages: s.state.stages.filter((x) => x.id !== "groups"),
    groups: s.state.groups.filter((x) => x.stageId !== "groups"),
    matches: s.state.matches.filter((x) => x.stageId !== "groups"),
  });

  it("replaces the final round in one write", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "final-swap");
    const before = await adminState(cookie, "final-swap");
    const res = await run(cookie, "final-swap", {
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
    expect(res.status).toBe(200);
    expect((await json<Answer>(res)).version).toBe(before.version + 1);
    const after = finalsOf(await adminState(cookie, "final-swap"));
    expect(after.stages.map((s) => [s.id, s.kind])).toEqual([["round2", "group"]]);
    expect(after.groups).toHaveLength(1);
    expect(after.matches.length).toBe(6);
    expect(after.matches.every((m) => m.stageId === "round2")).toBe(true);

    const none = await run(cookie, "final-swap", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: { kind: "none" },
    });
    expect(none.status).toBe(200);
    expect(finalsOf(await adminState(cookie, "final-swap"))).toEqual({
      stages: [],
      groups: [],
      matches: [],
    });
  });

  it("keeps the old final round when the replacement is refused", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "final-keep");
    const before = await adminState(cookie, "final-keep");
    expect(finalsOf(before).matches.length).toBeGreaterThan(0);
    // Rank 1 twice lists every group winner twice: the new plan fails validation.
    const refused = await run(cookie, "final-keep", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: {
        kind: "followUp",
        matchMinutes: 10,
        pauseMinutes: 5,
        fields: 1,
        ranks: [1, 1],
        names: ["Finalrunde"],
      },
    });
    expect(refused.status).toBe(422);
    expect((await json(refused)).code).toBe("invalidState");
    // A bracket on unknown groups is refused as well.
    const unknown = await run(cookie, "final-keep", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: {
        kind: "bracket",
        matchMinutes: 10,
        pauseMinutes: 5,
        fields: 1,
        bracket: { kind: "semifinal", groupIds: ["A", "Z"] },
      },
    });
    expect(unknown.status).toBe(404);
    expect((await json(unknown)).code).toBe("unknownGroup");
    const after = await adminState(cookie, "final-keep");
    expect(after.version).toBe(before.version);
    expect(finalsOf(after)).toEqual(finalsOf(before));
  });

  it("refuses to replace a final round that has started", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "final-started");
    await playGroups(cookie, "final-started", token);
    await helperCommand(token, { type: "startMatch", matchId: "finals-sf1" });
    const res = await run(cookie, "final-started", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: { kind: "none" },
    });
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe("stageStarted");
  });
});

describe("absolute corrections after the fix round", () => {
  /** A semifinal at 1:1, entered by the helper. Answers the version the helper saw. */
  async function levelSemifinal(slug: string) {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, slug);
    await playGroups(cookie, slug, token);
    const sf = "finals-sf1";
    await helperCommand(token, { type: "startMatch", matchId: sf });
    await helperCommand(token, { type: "goal", matchId: sf, side: "home", delta: 1 });
    const seen = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId: sf, side: "away", delta: 1 }),
    );
    return { cookie, token, sf, seen };
  }

  it("accepts penalties queued after the helper's own goals", async () => {
    const { token, sf, seen } = await levelSemifinal("after-own");
    const goal = (clientId: string, delta: 1 | -1) =>
      helperCommand(token, { type: "goal", matchId: sf, side: "home", delta, clientId });
    expect((await goal("own-goal-0001", 1)).status).toBe(200);
    expect((await goal("own-goal-0002", -1)).status).toBe(200);
    const penalties = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      clientId: "own-pens-0003",
      after: ["own-goal-0001", "own-goal-0002"],
    });
    expect(penalties.status).toBe(200);
    // Without `after` the same entry is a conflict: the goals came after the version it saw.
    const { token: token2, sf: sf2, seen: seen2 } = await levelSemifinal("after-none");
    await helperCommand(token2, { type: "goal", matchId: sf2, side: "home", delta: 1 });
    await helperCommand(token2, { type: "goal", matchId: sf2, side: "home", delta: -1 });
    const bare = await helperCommand(token2, {
      type: "setPenalties",
      matchId: sf2,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen2.version,
    });
    expect({ status: bare.status, code: (await json(bare)).code }).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("does not excuse an entry of someone else that the sender names in after", async () => {
    const { cookie, token, sf, seen } = await levelSemifinal("after-foreign");
    const { version } = await adminState(cookie, "after-foreign");
    const organiser = await command(cookie, "after-foreign", {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 5, away: 4 },
      expectedVersion: version,
      clientId: "organiser-0001",
    });
    expect(organiser.status).toBe(200);
    const stale = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
      after: ["organiser-0001"],
    });
    expect({ status: stale.status, code: (await json(stale)).code }).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("refuses an invalid after list", async () => {
    const { token, sf, seen } = await levelSemifinal("after-bad");
    for (const after of [["x"], "own-goal-0001", Array.from({ length: 101 }, () => "abcdefgh")]) {
      const res = await helperCommand(token, {
        type: "setPenalties",
        matchId: sf,
        penalties: { home: 4, away: 3 },
        expectedVersion: seen.version,
        after,
      });
      expect(res.status).toBe(400);
    }
  });

  it("refuses an expectedVersion from the future for every command", async () => {
    const { cookie, token, sf, seen } = await levelSemifinal("future-all");
    const penalties = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version + 1,
    });
    expect({ status: penalties.status, code: (await json(penalties)).code }).toEqual({
      status: 409,
      code: "versionConflict",
    });
    const { version } = await adminState(cookie, "future-all");
    const details = await command(cookie, "future-all", {
      type: "setVisibility",
      visibility: "public",
      expectedVersion: version + 1,
    });
    expect(details.status).toBe(409);
  });

  it("refuses a stale correction after a rank override changed who plays", async () => {
    const { cookie, token, sf, seen } = await levelSemifinal("after-override");
    const { version } = await adminState(cookie, "after-override");
    const override = await command(cookie, "after-override", {
      type: "setRankOverride",
      expectedVersion: version,
      groupId: "B",
      teamId: "b3",
      rank: 2,
      reason: "Fehler im Spielbericht",
    });
    expect(override.status).toBe(200);
    const stale = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
    });
    expect({ status: stale.status, code: (await json(stale)).code }).toEqual({
      status: 409,
      code: "versionConflict",
    });
  });

  it("still accepts a correction after an organiser only moved match times", async () => {
    const { cookie, token, sf, seen } = await levelSemifinal("after-reorder");
    const state = await adminState(cookie, "after-reorder");
    const order = state.state.matches.filter((m) => m.stageId === "finals").map((m) => m.id);
    const reorder = await command(cookie, "after-reorder", {
      type: "reorderMatches",
      expectedVersion: state.version,
      stageId: "finals",
      order,
    });
    expect(reorder.status).toBe(200);
    const penalties = await helperCommand(token, {
      type: "setPenalties",
      matchId: sf,
      penalties: { home: 4, away: 3 },
      expectedVersion: seen.version,
    });
    expect(penalties.status).toBe(200);
  });
});

describe("final round without a change", () => {
  it("answers changed: false for none on a tournament without a final round", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "final-none-twice");
    const first = await run(cookie, "final-none-twice", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: { kind: "none" },
    });
    expect((await json<Answer>(first)).changed).toBe(true);
    const before = await adminState(cookie, "final-none-twice");
    const auditBefore = await json<{ entries: unknown[] }>(
      await call("/api/v1/admin/tournaments/final-none-twice/audit", { cookie }),
    );
    const again = await run(cookie, "final-none-twice", {
      type: "replaceFinalRound",
      sourceStageId: "groups",
      round: { kind: "none" },
    });
    expect(again.status).toBe(200);
    const body = await json<Answer>(again);
    expect({ changed: body.changed, version: body.version }).toEqual({
      changed: false,
      version: before.version,
    });
    const auditAfter = await json<{ entries: unknown[] }>(
      await call("/api/v1/admin/tournaments/final-none-twice/audit", { cookie }),
    );
    expect(auditAfter.entries).toEqual(auditBefore.entries);
  });
});

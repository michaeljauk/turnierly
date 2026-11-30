/**
 * Third fix round for milestone 4: an undo excuses only the later entries it names, `after`
 * excuses only result entries of the match, a future entryVersion is refused, and the helper
 * page counts only the entries its queue still sends on its own.
 */
import { describe, expect, it } from "vitest";
import { nextSendable, pendingEntries, queueEntry, requestBody } from "../public/js/policy.js";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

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

const outcome = async (res: Response) => ({
  status: res.status,
  code: (await json(res.clone())).code,
});

describe("undo names its later entries", () => {
  it("undoes the newest own goal that waited in the queue before the undo", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3-undo-queue";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const known = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    // Offline: a goal, then undo. The undo's entry names the goal, as helper.js builds it.
    type Command = Record<string, unknown> & { matchId: string };
    const goal = queueEntry<Command>([], "queued-goal-01", {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
    });
    const undo = queueEntry<Command>([goal], "queued-undo-01", { type: "undo", matchId });
    expect(undo.after).toEqual(["queued-goal-01"]);
    expect((await helperCommand(token, requestBody(goal, goal.command))).status).toBe(200);
    // The real client resends a goal whose answer got lost and gets its version first. This
    // undo names the version before the goal, as after a discarded goal the room did store:
    // `after` names the goal, so it does not make the undo stale. Since fix round 12 the room
    // takes back only the named version, and the goal is newer: it refuses with `undoNotNewest`
    // and takes back nothing (until round 11 it took back the goal the undo did not name).
    const res = await helperCommand(
      token,
      requestBody(undo, { ...undo.command, entryVersion: known.version }),
    );
    expect({ status: res.status, code: (await json(res.clone())).code }).toEqual({
      status: 409,
      code: "undoNotNewest",
    });
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    expect(m?.score).toEqual({ home: 1, away: 1 });
  });

  it("does not excuse a later goal of the same link that the undo does not name", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3-undo-unnamed";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const mine = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    // Another phone on the same link, with its own client id.
    await helperCommand(token, {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
      clientId: "phone-b-goal-1",
    });
    const res = await helperCommand(token, {
      type: "undo",
      matchId,
      entryVersion: mine.version,
      after: ["phone-a-other1"],
    });
    expect(await outcome(res)).toEqual({ status: 409, code: "undoStale" });
  });

  it("refuses an entryVersion the room has not reached", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3-undo-future";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    const res = await helperCommand(token, {
      type: "undo",
      matchId,
      entryVersion: goal.version + 1,
    });
    expect(await outcome(res)).toEqual({ status: 409, code: "versionConflict" });
    const after = await adminState(cookie, slug);
    expect(after.version).toBe(goal.version);
    expect(after.state.matches.find((x) => x.id === matchId)?.score).toEqual({
      home: 1,
      away: 0,
    });
  });
});

describe("after excuses only result entries of the match", () => {
  it("still excuses an organiser's own named result entry of the match", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3-admin-own";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const { version } = await adminState(cookie, slug);
    const first = await command(cookie, slug, {
      type: "setScore",
      matchId,
      score: { home: 2, away: 2 },
      expectedVersion: version,
      clientId: "admin-score-01",
    });
    expect(first.status).toBe(200);
    const second = await command(cookie, slug, {
      type: "setScore",
      matchId,
      score: { home: 3, away: 2 },
      expectedVersion: version,
      after: ["admin-score-01"],
    });
    expect(second.status).toBe(200);
  });
});

describe("helper queue count", () => {
  it("counts only the entries the queue still sends on its own", () => {
    const entry = (id: string, matchId: string, stuck = false) => ({
      id,
      command: { matchId },
      stuck,
    });
    const queue = [
      entry("a", "m1"),
      entry("b", "m1", true),
      entry("c", "m1"),
      entry("d", "m2"),
      entry("e", "m1"),
    ];
    expect(pendingEntries(queue).map((e) => e.id)).toEqual(["a", "d"]);
    expect(pendingEntries([entry("x", "m1", true), entry("y", "m1")])).toEqual([]);
    expect(nextSendable([entry("x", "m1", true), entry("y", "m1"), entry("z", "m2")])).toBe(2);
  });
});

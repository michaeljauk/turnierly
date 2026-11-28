/**
 * Fifth fix round for milestone 4: the phone's undo bookkeeping stays right after it discards an
 * undo the room may have stored, and across two tabs that share one record.
 */
import { describe, expect, it } from "vitest";
import {
  discardEntry,
  MAX_CLIENT_IDS,
  recordAnswer,
  recordClientId,
  rememberEntry,
  UNDONE_KEY,
} from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

async function score(cookie: string, slug: string, matchId: string) {
  const state = await json<AdminSnapshot>(
    await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
  );
  return state.state.matches.find((m) => m.id === matchId)?.score;
}

const outcome = async (res: Response | undefined) => ({
  status: res?.status,
  code: res ? (await json(res.clone())).code : undefined,
});

describe("helper undo bookkeeping after a discarded undo", () => {
  it("takes back the phone's newest goal when the discarded undo was never stored", async () => {
    const { cookie } = await signInAs();
    const slug = "fix5-undo-unsent";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    const [start, first, second] = phone.entries[matchId] ?? [];
    // The undo never reaches the room; the helper discards it.
    phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.entries[matchId]).toEqual([start, first]);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    phone.enqueue({ type: "undo", matchId });
    const res = await phone.sendFirst();
    expect(await outcome(res)).toEqual({ status: 200, code: undefined });
    expect((await json<{ data?: { undid?: number } }>(res as Response)).data?.undid).toBe(second);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    expect(phone.entries[matchId]).toEqual([start, first]);
    // The next undo takes back the first goal.
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    expect(phone.entries[matchId]).toEqual([start]);
  });

  it("after a stored discarded undo, the next undos take back the earlier goals in order", async () => {
    const { cookie } = await signInAs();
    const slug = "fix5-undo-stored";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    for (let i = 0; i < 3; i += 1) {
      phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
      await phone.sendFirst();
    }
    const [start, g1, g2] = phone.entries[matchId] ?? [];
    phone.enqueue({ type: "undo", matchId });
    await phone.sendFirst(true);
    phone.discardFirst();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 2 });
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(phone.entries[matchId]).toEqual([start, g1]);
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    expect(phone.entries[matchId]).toEqual([start]);
    expect(phone.entries[UNDONE_KEY]).toEqual(expect.arrayContaining([g1, g2]));
  });
});

describe("undo bookkeeping in policy.js, fix round 5", () => {
  const matchId = "m1";
  const undo = { clientId: "undo-0001", command: { type: "undo", matchId } };

  it("does not remember a version twice or one an undo took back", () => {
    expect(rememberEntry({ [matchId]: [3] }, matchId, 3)).toEqual({ [matchId]: [3] });
    expect(rememberEntry({ [matchId]: [3], [UNDONE_KEY]: [5] }, matchId, 5)).toEqual({
      [matchId]: [3],
      [UNDONE_KEY]: [5],
    });
    expect(rememberEntry({ [matchId]: [3] }, matchId, 5)).toEqual({ [matchId]: [3, 5] });
  });

  it("keeps the version a fresh undo took back", () => {
    const body = { changed: true, version: 6, data: { undid: 5 } };
    expect(recordAnswer({ [matchId]: [3, 5] }, { type: "undo", matchId }, body)).toEqual({
      [matchId]: [3],
      [UNDONE_KEY]: [5],
    });
  });

  it("keeps the client id of a stored result entry by version, not of an undo", () => {
    const goal = { type: "goal", matchId };
    expect(recordClientId({}, "goal-0001", goal, { changed: true, version: 4 })).toEqual({
      4: "goal-0001",
    });
    const duplicate = { changed: false, version: 9, data: { duplicate: true, version: 4 } };
    expect(recordClientId({}, "goal-0001", goal, duplicate)).toEqual({ 4: "goal-0001" });
    expect(recordClientId({}, "goal-0001", goal, { changed: false, version: 4 })).toEqual({});
    const undone = { changed: true, version: 5, data: { undid: 4 } };
    expect(recordClientId({}, "undo-0001", { type: "undo" }, undone)).toEqual({});
    let ids: Record<string, string> = {};
    for (let v = 1; v <= MAX_CLIENT_IDS + 2; v += 1) {
      ids = recordClientId(ids, `id-${v}`, goal, { changed: true, version: v });
    }
    expect(Object.keys(ids)).toHaveLength(MAX_CLIENT_IDS);
    expect(ids[1]).toBeUndefined();
    expect(ids[MAX_CLIENT_IDS + 2]).toBe(`id-${MAX_CLIENT_IDS + 2}`);
  });

  it("a discarded undo moves the newest own entry from `entries` to `discarded`", () => {
    const entries = { [matchId]: [3, 5], other: [4] };
    expect(discardEntry(entries, {}, { 5: "goal-0005" }, undo)).toEqual({
      entries: { [matchId]: [3], other: [4] },
      discarded: { [matchId]: ["undo-0001", "goal-0005"] },
    });
    // Without a known client id the entry still leaves `entries`.
    expect(discardEntry(entries, {}, {}, undo)).toEqual({
      entries: { [matchId]: [3], other: [4] },
      discarded: { [matchId]: ["undo-0001"] },
    });
    // A discarded goal leaves `entries` as it is.
    const goal = { clientId: "goal-0007", command: { type: "goal", matchId } };
    expect(discardEntry(entries, {}, { 5: "goal-0005" }, goal)).toEqual({
      entries,
      discarded: { [matchId]: ["goal-0007"] },
    });
    expect(discardEntry({}, {}, {}, undo)).toEqual({
      entries: {},
      discarded: { [matchId]: ["undo-0001"] },
    });
  });
});

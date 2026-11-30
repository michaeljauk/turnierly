/**
 * Fifth and sixth fix rounds for milestone 4: after the helper discards an undo the room may have
 * stored, the phone stops undo for the match until a new own entry; two tabs share one record.
 */
import { describe, expect, it } from "vitest";
import {
  abandonUndo,
  canUndo,
  recordAnswer,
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
  // Fix round 6 replaced the guessing of round 5: after a discarded undo the phone forgets its
  // entries of the match and the button stays off until a new own entry.
  it("stops undo for the match when the discarded undo was never stored", async () => {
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
    const known = [...(phone.entries[matchId] ?? [])];
    // The undo never reaches the room; the helper discards it.
    phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.entries[UNDONE_KEY]).toEqual(known);
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    // A new own goal: the undo takes back that goal and nothing else.
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
  });

  it("stops undo for the match when the discarded undo was stored", async () => {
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
    phone.enqueue({ type: "undo", matchId });
    await phone.sendFirst(true);
    phone.discardFirst();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 2 });
    expect(phone.entries[matchId]).toEqual([]);
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    // A new own goal: the undo names the discarded undo in `after` and takes back the new goal.
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 2 });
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

  it("a discarded or refused undo forgets the match's own entries", () => {
    const entries = { [matchId]: [3, 5], other: [4], [UNDONE_KEY]: [2] };
    expect(abandonUndo(entries, [undo], undo)).toEqual({
      entries: { [matchId]: [], other: [4], [UNDONE_KEY]: [2, 3, 5] },
      queue: [],
      dropped: [],
    });
    // Fix round 7: an undo that is no longer in the queue was handled by another tab, so
    // nothing changes (before: the match's entries were forgotten).
    expect(abandonUndo({}, [], undo)).toEqual({ entries: {}, queue: [], dropped: [] });
  });

  it("drops the undos behind it that no newer queued entry covers", () => {
    const entry = (clientId: string, type: string, match = matchId) => ({
      clientId,
      command: { type, matchId: match },
    });
    const otherUndo = entry("undo-other", "undo", "other");
    const undo2 = entry("undo-0002", "undo");
    const goal = entry("goal-0003", "goal");
    const undo4 = entry("undo-0004", "undo");
    const undo5 = entry("undo-0005", "undo");
    const queue = [undo, otherUndo, undo2, goal, undo4, undo5];
    expect(abandonUndo({ [matchId]: [3] }, queue, undo)).toEqual({
      entries: { [matchId]: [], [UNDONE_KEY]: [3] },
      queue: [otherUndo, goal, undo4],
      dropped: [undo2, undo5],
    });
  });
});

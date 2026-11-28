/**
 * Fourth fix round for milestone 4: a helper undo takes back only an entry of its own phone, and
 * the phone's undo bookkeeping stays right after it discards an entry the queue gave up on.
 */
import { describe, expect, it } from "vitest";
import {
  canUndo,
  forgetEntry,
  outgoing,
  queueEntry,
  recordAnswer,
  sentCommand,
  UNDONE_KEY,
} from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

interface Answer {
  code?: string;
  version: number;
  changed?: boolean;
  data?: { duplicate?: boolean; version?: number; undid?: number } | null;
}

const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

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

describe("helper undo names an entry of its own phone", () => {
  it("refuses a helper undo without a target, the organiser may still undo", async () => {
    const { cookie } = await signInAs();
    const slug = "fix4-no-target";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 });
    const res = await helperCommand(token, { type: "undo", matchId });
    expect(await outcome(res)).toEqual({ status: 409, code: "notYourEntry" });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    const organiser = await command(cookie, slug, { type: "undo", matchId });
    expect(organiser.status).toBe(200);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
  });

  it("accepts a helper undo that names its target by client id in `after`", async () => {
    const { cookie } = await signInAs();
    const slug = "fix4-by-client-id";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = { type: "goal", matchId, side: "away", delta: 1, clientId: "phone-a-goal-1" };
    const stored = await json<Answer>(await helperCommand(token, goal));
    const res = await helperCommand(token, { type: "undo", matchId, after: ["phone-a-goal-1"] });
    expect(await outcome(res)).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    // The answer names the entry it took back.
    expect((await json<Answer>(res)).data).toEqual({ undid: stored.version });
  });

  it("answers `undid` also to a resend of a stored undo", async () => {
    const { cookie } = await signInAs();
    const slug = "fix4-undo-dup";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    const undo = { type: "undo", matchId, entryVersion: goal.version, clientId: "undo-dup-0001" };
    const first = await json<Answer>(await helperCommand(token, undo));
    const again = await json<Answer>(await helperCommand(token, undo));
    expect(again.data).toEqual({ duplicate: true, version: first.version, undid: goal.version });
  });
});

describe("helper undo bookkeeping after a discarded entry", () => {
  // Fix round 12 changed this test. Until round 11 the undo took back the discarded goal (the
  // newest entry, named in `after`) and a second undo the phone's goal before it. Now a helper
  // undo with `entryVersion` takes back only that version: the undo names the phone's known goal,
  // the discarded goal is newer, so the room refuses and the page stops undo for the match.
  it("refuses an undo while a discarded goal the room did store is newer (undoNotNewest)", async () => {
    const { cookie } = await signInAs();
    const slug = "fix4-discard-stored";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    const known = [...(phone.entries[matchId] ?? [])];
    // The room stores the second goal, but the phone gets no answer, the queue gives up on it
    // (server errors) and the helper discards it.
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst(true);
    const discarded = phone.discardFirst();
    // Nothing is remembered for an entry without an answer.
    expect(phone.entries[matchId]).toEqual(known);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    // The next undo names the discarded goal in `after` (not stale) and the known goal's version.
    const undo = phone.enqueue({ type: "undo", matchId });
    expect(undo.after).toEqual([discarded.clientId]);
    expect(sentCommand(phone.next(), phone.entries).entryVersion).toBe(known.at(-1));
    expect(await outcome(await phone.sendFirst())).toEqual({
      status: 409,
      code: "undoNotNewest",
    });
    // Nothing was taken back: neither the discarded goal nor the known goal.
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    // A refused undo: the page forgets its own entries of the match, Undo stays off.
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("does not remember a discarded goal the room never stored", async () => {
    const { cookie } = await signInAs();
    const slug = "fix4-discard-unsent";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await phone.sendFirst();
    const known = [...(phone.entries[matchId] ?? [])];
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    phone.discardFirst();
    expect(phone.entries[matchId]).toEqual(known);
    phone.enqueue({ type: "undo", matchId });
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    expect(phone.entries[matchId]).toEqual(known.slice(0, 1));
  });
});

describe("undo bookkeeping in policy.js", () => {
  const matchId = "m1";
  const undo = { type: "undo", matchId };

  it("sends an undo without a version only when the phone has no own entry", () => {
    expect(outgoing(undo, {})).toEqual(undo);
    expect(outgoing(undo, { [matchId]: [3, 5] })).toEqual({ ...undo, entryVersion: 5 });
  });

  it("forgets the entry the room took back, not simply the newest", () => {
    expect(forgetEntry({ [matchId]: [3, 5] }, matchId, 9)).toEqual({ [matchId]: [3, 5] });
    expect(forgetEntry({ [matchId]: [3, 5] }, matchId, 3)).toEqual({ [matchId]: [5] });
    const sent = { ...undo, entryVersion: 5 };
    // A resend of an undo that took back an older own entry (named in `after`).
    const body = { changed: false, version: 8, data: { duplicate: true, version: 7, undid: 3 } };
    // Fix round 5: the taken-back version also goes under UNDONE_KEY.
    expect(recordAnswer({ [matchId]: [3, 5] }, sent, body)).toEqual({
      [matchId]: [5],
      [UNDONE_KEY]: [3],
    });
  });

  it("names discarded entries of the match in `after`", () => {
    const entry = queueEntry([], "next-entry", undo, { [matchId]: ["gone-1"], other: ["x"] });
    expect(entry.after).toEqual(["gone-1"]);
  });

  it("enables undo only with an own entry, known or queued", () => {
    const goal = { command: { type: "goal", matchId } };
    const queuedUndo = { command: undo };
    expect(canUndo({}, [], matchId)).toBe(false);
    expect(canUndo({ other: [4] }, [], matchId)).toBe(false);
    expect(canUndo({ [matchId]: [4] }, [], matchId)).toBe(true);
    expect(canUndo({}, [goal], matchId)).toBe(true);
    expect(canUndo({ [matchId]: [4] }, [queuedUndo], matchId)).toBe(false);
  });
});

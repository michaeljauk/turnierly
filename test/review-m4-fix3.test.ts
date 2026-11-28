/**
 * Cold review of the third m4 fix round (uncommitted on top of c45102d). Each test states an
 * invariant; the tests that fail show where the fix round breaks it.
 *
 * helper.js cannot load in a test (it reads `location` and the DOM). `HelperPhone` keeps its
 * queue and undo bookkeeping with the real policy.js functions (`queueEntry`, `outgoing`,
 * `requestBody`, `recordAnswer`), as helper.js does.
 */
import { describe, expect, it } from "vitest";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

interface Answer {
  ok: boolean;
  code?: string;
  version: number;
  changed?: boolean;
  data?: { duplicate?: boolean; version?: number } | null;
}

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

const outcome = async (res: Response | undefined) => ({
  status: res?.status,
  code: res ? (await json(res.clone())).code : undefined,
});

describe("review m4-fix3: undo after a lost answer (real client flow)", () => {
  it("sends the version of the resent goal, not the older one", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3r-lost-answer";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    const first = phone.lastSent(matchId);
    // Second goal: stored, answer lost. It stays first in the queue.
    const goal = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst(true);
    // Undo pressed while the goal still waits: `after` names it.
    const undo = phone.enqueue({ type: "undo", matchId });
    expect(undo.after).toEqual([goal.clientId]);
    // The queue resends the goal first; the duplicate answer carries the goal's version.
    const resend = await phone.sendFirst();
    expect((await json<Answer>(resend!.clone())).data?.duplicate).toBe(true);
    const second = phone.lastSent(matchId);
    expect(second).toBeGreaterThan(first!);
    // So the undo leaves with the second goal's version (review-m4.test.ts sends `first`).
    const res = await phone.sendFirst();
    expect(await outcome(res)).toEqual({ status: 200, code: undefined });
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    expect(m?.score).toEqual({ home: 1, away: 0 });
  });
});

describe("review m4-fix3: undo never takes back another phone's entry", () => {
  it("does not let a phone without own entries undo another phone's goal on the same link", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3r-no-own";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const a = new HelperPhone(token, "phone-a");
    const b = new HelperPhone(token, "phone-b");
    b.enqueue({ type: "startMatch", matchId });
    await b.sendFirst();
    b.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await b.sendFirst();
    // Phone A (same link, nothing entered on this match yet): its Undo button is off, so the
    // page does not queue an undo. An older page or a crafted request still sends one.
    expect(a.mayUndo(matchId)).toBe(false);
    expect(() => a.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
    a.enqueueUnchecked({ type: "undo", matchId });
    const res = await a.sendFirst();
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    // Phone B's goal must stay.
    expect({ status: res?.status, score: m?.score }).toEqual({
      status: 409,
      score: { home: 0, away: 1 },
    });
  });

  it("does not let a phone that took back its own goal undo another phone's later goal", async () => {
    const { cookie } = await signInAs();
    const slug = "fix3r-after-own-undo";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const a = new HelperPhone(token, "phone-a");
    const b = new HelperPhone(token, "phone-b");
    a.enqueue({ type: "startMatch", matchId });
    await a.sendFirst();
    a.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await a.sendFirst();
    // Phone A takes back its goal, then its start: its own list is empty again.
    a.enqueue({ type: "undo", matchId });
    expect((await a.sendFirst())?.status).toBe(200);
    a.enqueue({ type: "undo", matchId });
    expect((await a.sendFirst())?.status).toBe(200);
    expect(a.entries[matchId]).toEqual([]);
    // Phone B starts the match and enters a goal.
    b.enqueue({ type: "startMatch", matchId });
    await b.sendFirst();
    b.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await b.sendFirst();
    // Phone A has no own entry left: its Undo button is off. An older page or a crafted
    // request still sends the undo.
    expect(a.mayUndo(matchId)).toBe(false);
    expect(() => a.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
    a.enqueueUnchecked({ type: "undo", matchId });
    const res = await a.sendFirst();
    const m = (await adminState(cookie, slug)).state.matches.find((x) => x.id === matchId);
    expect({ status: res?.status, score: m?.score }).toEqual({
      status: 409,
      score: { home: 0, away: 1 },
    });
  });
});

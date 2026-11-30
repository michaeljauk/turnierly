/**
 * Review of fix round 5 (d90b88a), turned into tests of fix round 6: after a discarded undo, or
 * an undo the room refused for good, the phone does not guess which own entry of the match is
 * still in force. It forgets its entries of the match, the undo button of the match stays off
 * until the phone has a new own entry there, and the queued undos that rested on the forgotten
 * entries are not sent. "Button on" is modelled with `canUndo`, as helper.js does.
 */
import { describe, expect, it } from "vitest";
import { abandonUndo, canUndo, recordAnswer, UNDONE_KEY } from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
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

/** A new own goal, confirmed by the room, then an undo of it: the undo works again. */
async function newGoalThenUndo(phone: HelperPhone, matchId: string, side: "home" | "away") {
  phone.enqueue({ type: "goal", matchId, side, delta: 1 });
  expect((await phone.sendFirst())?.status).toBe(200);
  const goal = phone.lastSent(matchId);
  expect(canUndo(phone.entries, phone.queue, matchId)).toBe(true);
  phone.enqueue({ type: "undo", matchId });
  const res = await phone.sendFirst();
  expect(await outcome(res)).toEqual({ status: 200, code: undefined });
  expect((await json<{ data?: { undid?: number } }>(res as Response)).data?.undid).toBe(goal);
  // That was the only own entry the phone knows of: the button is off again.
  expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
}

describe("review m4-fix5: discarded undo, button off until a new own entry", () => {
  it("P1 an earlier own goal that the phone already undid sits before the real goal", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p1-earlier-undone";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    // A wrong goal, taken back at once.
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "undo", matchId });
    await phone.sendFirst();
    // The real goal.
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await phone.sendFirst();
    const known = [...(phone.entries[matchId] ?? [])];
    // The next undo never reaches the room; the helper discards it.
    phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.entries[UNDONE_KEY]).toEqual(expect.arrayContaining(known));
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 1 });
    // A new own goal makes undo work again; it takes back only that goal.
    await newGoalThenUndo(phone, matchId, "home");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 1 });
  });

  it("P2 an undo queued behind the discarded undo is dropped with it", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p2-queued-behind";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    // Two undos pressed; the first gets stuck (never stored) and the helper discards it.
    phone.enqueue({ type: "undo", matchId });
    const second = phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    // The second undo rested on the forgotten entries: it leaves the queue unsent and the
    // helper sees it in the not-sent notice.
    expect(phone.queue).toEqual([]);
    expect(phone.dropped).toEqual([second]);
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    await newGoalThenUndo(phone, matchId, "away");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
  });

  it("P2b an undo behind a newer queued goal stays: it names that goal", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p2b-covered";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "undo", matchId });
    const goal = phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    const undo = phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.queue).toEqual([goal, undo]);
    expect(phone.dropped).toEqual([]);
    expect((await phone.sendFirst())?.status).toBe(200);
    expect(await outcome(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
  });

  it("P3 a new own goal after the discard: one undo, then the button is off", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p3-new-goal-after";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    // The away goal is the only own entry the phone knows of; the home goal stays.
    await newGoalThenUndo(phone, matchId, "away");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });
});

describe("review m4-fix5: another honest phone on the link", () => {
  it("P4 phone B's goal lies between phone A's start and phone A's goal", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p4-other-phone-between";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const a = new HelperPhone(token, "phone-a");
    const b = new HelperPhone(token, "phone-b");
    a.enqueue({ type: "startMatch", matchId });
    await a.sendFirst();
    b.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await b.sendFirst();
    a.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await a.sendFirst();
    a.enqueue({ type: "undo", matchId });
    a.discardFirst();
    expect(canUndo(a.entries, a.queue, matchId)).toBe(false);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
    // A new own goal of A: A's undo takes back only that goal; B's goal stands.
    await newGoalThenUndo(a, matchId, "away");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
  });

  it("P4b an undo the room refuses for good stops undo for the match", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p4b-refused";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const a = new HelperPhone(token, "phone-a");
    const b = new HelperPhone(token, "phone-b");
    a.enqueue({ type: "startMatch", matchId });
    await a.sendFirst();
    a.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await a.sendFirst();
    b.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await b.sendFirst();
    // A's undo names A's goal, but B's goal came later: refused for good.
    a.enqueue({ type: "undo", matchId });
    const second = a.enqueue({ type: "undo", matchId });
    expect(await outcome(await a.sendFirst())).toEqual({ status: 409, code: "undoStale" });
    expect(a.queue).toEqual([]);
    expect(a.dropped).toEqual([second]);
    expect(a.entries[matchId]).toEqual([]);
    expect(canUndo(a.entries, a.queue, matchId)).toBe(false);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
    await newGoalThenUndo(a, matchId, "away");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
  });
});

describe("review m4-fix5: client-id window (CLIENT_ID_WINDOW = 5000 in src/tournament-room.ts)", () => {
  it("P5 a goal stored with a lost answer and resent within 5000 versions counts once", async () => {
    const { cookie } = await signInAs();
    const slug = "rv5-p5-window";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const other = "B-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst(true); // stored, answer lost: stays in the queue
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    // Organiser traffic with client ids on another match, just inside the window of 5000
    // versions. A real tournament day has a few hundred commands. A resend after more than 5000
    // stored commands would count twice (docs/api.md, "Client ids").
    let res = await command(cookie, slug, { type: "startMatch", matchId: other });
    expect(res.status).toBe(200);
    for (let i = 0; i < 4990; i += 1) {
      res = await command(cookie, slug, {
        type: "goal",
        matchId: other,
        side: "home",
        delta: i % 2 === 0 ? 1 : -1,
        clientId: `organiser-${i}`,
      });
      if (res.status !== 200) throw new Error(`${i}: ${await res.text()}`);
    }
    const resend = await phone.sendFirst();
    expect(resend?.status).toBe(200);
    expect((await json<{ data?: { duplicate?: boolean } }>(resend as Response)).data).toEqual(
      expect.objectContaining({ duplicate: true }),
    );
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  }, 600_000);
});

describe("review m4-fix5: two tabs and a discarded undo (policy only)", () => {
  it("P6 a late answer in the other tab does not bring back a forgotten entry", () => {
    const matchId = "A-r1-1";
    const entries = { [matchId]: [10, 15], "B-r1-1": [12] };
    const undo = { clientId: "undo-entry", command: { type: "undo", matchId } };
    const after = abandonUndo(entries, [undo], undo);
    expect(after.entries[matchId]).toEqual([]);
    expect(after.entries["B-r1-1"]).toEqual([12]);
    expect(after.entries[UNDONE_KEY]).toEqual([10, 15]);
    // Tab 2's request for the goal was still open; its duplicate answer arrives now.
    const late = recordAnswer(
      after.entries,
      { type: "goal", matchId },
      { changed: false, version: 30, data: { duplicate: true, version: 15 } },
    );
    expect(late[matchId]).toEqual([]);
    // A new entry of the match counts again.
    const fresh = recordAnswer(late, { type: "goal", matchId }, { changed: true, version: 31 });
    expect(fresh[matchId]).toEqual([31]);
  });
});

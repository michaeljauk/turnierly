/**
 * Fix round 7: an undo queued behind a result entry that the helper discarded or that the room
 * refused for good, two tabs that handle one answer, the helper queue model and the "not sent"
 * list. The cold-review probes R1 and R2 stay in review-m4-fix6.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  abandonEntry,
  abandonUndo,
  applyAnswer,
  canUndo,
  discardEntry,
  MAX_NOT_SENT,
  MAX_SERVER_TRIES,
  MAX_UNDONE,
  noteNotSent,
  recordAnswer,
  sentCommand,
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

const code = async (res: Response | undefined) =>
  res ? { status: res.status, code: (await json<{ code?: string }>(res.clone())).code } : null;

const entry = (clientId: string, type: string, matchId = "m1") => ({
  clientId,
  command: { type, matchId },
  after: [] as string[],
});

describe("an undo queued behind a discarded or refused result entry (M1)", () => {
  it("offline: goal, wrong goal, undo; the wrong goal never reaches the room and is discarded", async () => {
    const { cookie } = await signInAs();
    const slug = "fix7-offline-unsent";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    // All three wait in the queue: the undo's `after` names both goals.
    const g1 = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    const g2 = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    const u = phone.enqueue({ type: "undo", matchId });
    expect(u.after).toEqual([g1.clientId, g2.clientId]);
    await phone.sendFirst();
    phone.discardFirst();
    // The undo now names only the discarded goal and leaves without a version.
    expect(phone.queue).toEqual([{ ...u, after: [g2.clientId], target: g2.clientId }]);
    expect(sentCommand(phone.queue[0] as typeof u, phone.entries)).toEqual(u.command);
    expect(phone.entries[matchId]).toEqual([]);
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
    // The room does not take back the first goal: the newest entry is not named.
    expect(await code(await phone.sendFirst())).toEqual({ status: 409, code: "notYourEntry" });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    expect(phone.queue).toEqual([]);
    expect(canUndo(phone.entries, phone.queue, matchId)).toBe(false);
  });

  it("offline: the discarded wrong goal was stored; the undo takes back that goal only", async () => {
    const { cookie } = await signInAs();
    const slug = "fix7-offline-stored";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    await phone.sendFirst();
    await phone.sendFirst(true);
    phone.discardFirst();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
    expect(await code(await phone.sendFirst())).toEqual({ status: 200, code: undefined });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    expect(phone.dropped).toEqual([]);
  });

  it("a refused goal: the undo behind it is not sent and goes to the not-sent list", async () => {
    const { cookie } = await signInAs();
    const slug = "fix7-refused";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    const known = [...(phone.entries[matchId] ?? [])];
    // -1 for the away team at 0 goals: the room refuses it for good.
    phone.enqueue({ type: "goal", matchId, side: "away", delta: -1 });
    const u = phone.enqueue({ type: "undo", matchId });
    const refused = await phone.sendFirst();
    expect(refused?.status).toBeGreaterThanOrEqual(400);
    expect(refused?.status).toBeLessThan(500);
    expect(phone.queue).toEqual([]);
    expect(phone.dropped).toEqual([u]);
    expect(phone.notSent).toEqual([{ clientId: u.clientId, command: u.command }]);
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.entries[UNDONE_KEY]).toEqual(known);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });

  it("a discarded or refused entry with no undo resting on it changes nothing else", () => {
    const g2 = entry("g2", "goal");
    const g3 = entry("g3", "goal");
    const u = entry("u", "undo");
    const entries = { m1: [3] };
    for (const how of ["discarded", "refused"] as const) {
      expect(abandonEntry(entries, [g2, g3, u], g2, how)).toEqual({
        entries,
        queue: [g3, u],
        dropped: [],
      });
    }
  });

  it("only the first uncovered undo rests on the entry; the rest rested on forgotten entries", () => {
    const g2 = entry("g2", "goal");
    const g3 = entry("g3", "goal");
    const u1 = entry("u1", "undo");
    const u2 = entry("u2", "undo");
    const u3 = entry("u3", "undo");
    const other = entry("o1", "undo", "m2");
    const queue = [g2, g3, other, u1, u2, u3];
    // g3 covers u1; u2 is meant for g2; u3 for the confirmed entry 3, which the phone forgets.
    expect(abandonEntry({ m1: [3], m2: [4] }, queue, g2, "discarded")).toEqual({
      entries: { m1: [], m2: [4], [UNDONE_KEY]: [3] },
      queue: [g3, other, u1, { ...u2, after: ["g2"], target: "g2" }],
      dropped: [u3],
    });
    expect(abandonEntry({ m1: [3], m2: [4] }, queue, g2, "refused")).toEqual({
      entries: { m1: [], m2: [4], [UNDONE_KEY]: [3] },
      queue: [g3, other, u1],
      dropped: [u2, u3],
    });
  });
});

describe("two tabs: an entry the other tab already handled (M2)", () => {
  it("a stale discard button changes nothing", () => {
    const u1 = entry("u1", "undo");
    const g3 = entry("g3", "goal");
    const state = {
      queue: [g3],
      entries: { m1: [20], [UNDONE_KEY]: [10] },
      discarded: {},
      notSent: [],
    };
    expect(discardEntry(state, u1)).toEqual({ state, dropped: [] });
    expect(discardEntry(state, entry("g2", "goal"))).toEqual({ state, dropped: [] });
  });

  it("a late refusal of an entry that is gone changes nothing", () => {
    const g2 = entry("g2", "goal");
    const u = entry("u", "undo");
    const state = { queue: [u], entries: { m1: [20] }, discarded: {}, notSent: [] };
    const refusal = { code: "matchNotLive" };
    expect(applyAnswer(state, g2, g2.command, 409, refusal).state).toEqual(state);
    expect(abandonUndo(state.entries, state.queue, entry("u0", "undo"))).toEqual({
      entries: state.entries,
      queue: state.queue,
      dropped: [],
    });
  });
});

describe("the helper queue model mirrors helper.js (L1)", () => {
  it("counts server errors up to MAX_SERVER_TRIES, then gives up on the entry", () => {
    const phone = new HelperPhone("no-token", "phone-a");
    const g = phone.enqueue({ type: "goal", matchId: "A-r1-1", side: "home", delta: 1 });
    for (let i = 1; i < MAX_SERVER_TRIES; i += 1) {
      expect(phone.answer(500).stuck).toBe(false);
      expect(phone.queue).toEqual([{ ...g, tries: i }]);
    }
    expect(phone.answer(503).stuck).toBe(true);
    expect(phone.queue).toEqual([{ ...g, tries: MAX_SERVER_TRIES, stuck: true }]);
    expect(() => phone.next()).toThrow("nothing to send");
  });

  it("keeps the entry without counting on no network, rate limits and stateInvalid", () => {
    const phone = new HelperPhone("no-token", "phone-a");
    const g = phone.enqueue({ type: "goal", matchId: "A-r1-1", side: "home", delta: 1 });
    const answers: [number, { code: string } | null][] = [
      [0, null],
      [408, null],
      [425, null],
      [429, null],
      [503, { code: "stateInvalid" }],
    ];
    for (const [status, body] of answers) {
      expect(phone.answer(status, body).outcome).toBe("retry");
      expect(phone.queue).toEqual([g]);
    }
  });

  it("clears the whole queue when the link is gone", () => {
    const phone = new HelperPhone("no-token", "phone-a");
    const a = phone.enqueue({ type: "goal", matchId: "A-r1-1", side: "home", delta: 1 });
    const b = phone.enqueue({ type: "startMatch", matchId: "B-r1-1" });
    expect(phone.answer(404, { code: "linkRevoked" }).outcome).toBe("linkGone");
    expect(phone.queue).toEqual([]);
    expect(phone.gone).toEqual([a, b]);
  });

  it("sends other matches past a stuck entry and discards a stuck entry that is not first", async () => {
    const { cookie } = await signInAs();
    const slug = "fix7-stuck";
    const { token } = await setUpCup(cookie, slug);
    const phone = new HelperPhone(token, "phone-a");
    const startA = phone.enqueue({ type: "startMatch", matchId: "A-r1-1" });
    const startB = phone.enqueue({ type: "startMatch", matchId: "B-r1-1" });
    const goalA = phone.enqueue({ type: "goal", matchId: "A-r1-1", side: "home", delta: 1 });
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    // A's start is stuck, A's goal waits behind it, B's start goes on.
    expect(phone.next()).toBe(startB);
    expect((await phone.sendFirst())?.status).toBe(200);
    expect(phone.queue.map((e) => e.clientId)).toEqual([startA.clientId, goalA.clientId]);
    // Now a stuck entry that is not first: B's goal gives up too.
    const goalB = phone.enqueue({ type: "goal", matchId: "B-r1-1", side: "away", delta: 1 });
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    expect(phone.queue[2]).toEqual({ ...goalB, tries: MAX_SERVER_TRIES, stuck: true });
    phone.discard(2);
    expect(phone.discarded["B-r1-1"]).toEqual([goalB.clientId]);
    expect(phone.queue.map((e) => e.clientId)).toEqual([startA.clientId, goalA.clientId]);
    expect(await score(cookie, slug, "B-r1-1")).toEqual({ home: 0, away: 0 });
  });
});

describe("the not-sent list (L2)", () => {
  it("keeps each entry once, newest last, at most MAX_NOT_SENT", () => {
    const many = Array.from({ length: MAX_NOT_SENT + 5 }, (_, i) => entry(`u${i}`, "undo"));
    const list = noteNotSent([], many);
    expect(list).toHaveLength(MAX_NOT_SENT);
    expect(list.at(-1)).toEqual({
      clientId: `u${MAX_NOT_SENT + 4}`,
      command: many.at(-1)?.command,
    });
    expect(
      noteNotSent(list, [entry("u10", "undo")]).filter((e) => e.clientId === "u10"),
    ).toHaveLength(1);
    expect(noteNotSent(list, [])).toBe(list);
  });

  it("stays after later entries are sent, until the helper closes it", async () => {
    const { cookie } = await signInAs();
    const slug = "fix7-not-sent";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    // The undo of the goal is lost, discarded; the undo behind it rested on forgotten entries.
    phone.enqueue({ type: "undo", matchId });
    const u2 = phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.notSent).toEqual([{ clientId: u2.clientId, command: u2.command }]);
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    expect((await phone.sendFirst())?.status).toBe(200);
    expect(phone.notSent).toEqual([{ clientId: u2.clientId, command: u2.command }]);
  });

  it("the helper page has the list's slot", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix7-page");
    const html = await (await call(`/h/${token}`)).text();
    expect(html).toContain('data-slot="not-sent"');
  });
});

describe("versions the phone no longer counts (NIT)", () => {
  it("keeps up to MAX_UNDONE of them", () => {
    expect(MAX_UNDONE).toBe(200);
    let entries: Record<string, number[]> = {};
    for (let v = 1; v <= MAX_UNDONE + 10; v += 1) {
      entries = recordAnswer(
        { ...entries, m1: [v] },
        { type: "undo", matchId: "m1" },
        { changed: true, version: v + 1000, data: { undid: v } },
      );
    }
    expect(entries[UNDONE_KEY]).toHaveLength(MAX_UNDONE);
    expect(entries[UNDONE_KEY]?.[0]).toBe(11);
  });
});

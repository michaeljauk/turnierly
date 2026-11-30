/**
 * Fix round 8: an undo narrowed to a discarded entry stays bound to it (F1a, F1b of the cold
 * review of round 7), the resend and Undo gates shared by helper.js and the phone model, writes
 * of only the changed parts of the stored state, the "not sent" list closed per tab, and the
 * connection state, queued wording and card notes of the helper page.
 */
import { describe, expect, it } from "vitest";
import {
  addEntry,
  applyAnswer,
  canUndo,
  changedKeys,
  closeNotSent,
  connectionState,
  discardEntry,
  MAX_SERVER_TRIES,
  nextSendable,
  notSentMarks,
  type QueueState,
  queuedKey,
  resendEntry,
  saveChanged,
  sentCommand,
  type StateKey,
} from "../public/js/policy.js";
import { de } from "../src/i18n/de";
import { en } from "../src/i18n/en";
import { call, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

const entry = (clientId: string, type: string, matchId = "m1") => ({
  clientId,
  command: { type, matchId },
  after: [] as string[],
  target: undefined as string | undefined,
  stuck: undefined as boolean | undefined,
  tries: undefined as number | undefined,
});

const empty = () => ({ discarded: {}, notSent: [] });

describe("an undo narrowed to a discarded entry stays bound to it (F1)", () => {
  it("F1a: a later refused entry does not drop the undo bound to another entry", () => {
    // Helper: G2 (stuck), G3, undo (for G3), undo (for G2). G2 is discarded: u2 is bound to g2.
    const g2 = { ...entry("g2", "goal"), stuck: true };
    const g3 = entry("g3", "goal");
    const u1 = entry("u1", "undo");
    const u2 = entry("u2", "undo");
    const s0 = { queue: [g2, g3, u1, u2], entries: { m1: [3] }, ...empty() };
    const s1 = discardEntry(s0, g2).state;
    expect(s1.queue.find((e) => e.clientId === "u2")?.target).toBe("g2");
    // The room refuses g3 for good: u1 rested on g3 and goes. u2 still names only g2.
    const next = applyAnswer(s1, g3, g3.command, 400, { code: "scoreOutOfRange" });
    expect(next.state.queue.map((e) => e.clientId)).toEqual(["u2"]);
    expect(next.dropped.map((e) => e.clientId)).toEqual(["u1"]);
  });

  it("F1b: a later discarded entry does not drop the undo bound to another entry", () => {
    const g2 = { ...entry("g2", "goal"), stuck: true };
    const g3 = entry("g3", "goal");
    const u1 = entry("u1", "undo");
    const u2 = entry("u2", "undo");
    const s1 = discardEntry(
      { queue: [g2, g3, u1, u2], entries: { m1: [3] }, ...empty() },
      g2,
    ).state;
    const stuck3 = { ...s1.queue[0]!, stuck: true };
    const s2 = discardEntry({ ...s1, queue: [stuck3, ...s1.queue.slice(1)] }, stuck3);
    // u1 is now bound to g3; u2 is still bound to g2 and is safe to send.
    expect(s2.state.queue.map((e) => [e.clientId, e.target])).toEqual([
      ["u1", "g3"],
      ["u2", "g2"],
    ]);
    expect(s2.dropped).toEqual([]);
  });

  it("a narrowed undo does not keep Undo off once the phone has a new own entry", () => {
    const g2 = { ...entry("g2", "goal"), stuck: true };
    const u = entry("u", "undo");
    const s1 = discardEntry({ queue: [g2, u], entries: { m1: [3] }, ...empty() }, g2).state;
    expect(s1.queue.map((e) => e.target)).toEqual(["g2"]);
    expect(canUndo(s1.entries, s1.queue, "m1")).toBe(false);
    // The helper enters a new goal G5 behind the narrowed undo: Undo is on for it.
    const s2 = addEntry(s1, "g5", { type: "goal", matchId: "m1" });
    expect(s2 && canUndo(s2.entries, s2.queue, "m1")).toBe(true);
    const s3 = s2 ? addEntry(s2, "u5", { type: "undo", matchId: "m1" }) : null;
    expect(s3?.queue.map((e) => [e.clientId, e.target])).toEqual([
      ["u", "g2"],
      ["g5", undefined],
      ["u5", undefined],
    ]);
    if (!s3) throw new Error("no queue");
    // The narrowed undo takes back g2 (version 7), G5 is stored at version 9: the undo for G5
    // names version 9.
    const [nu, g5, u5] = s3.queue;
    if (!nu || !g5 || !u5) throw new Error("queue");
    const body = { changed: true, version: 8, data: { undid: 7 } };
    const s4 = applyAnswer(s3, nu, sentCommand(nu, s3.entries), 200, body).state;
    const s5 = applyAnswer(s4, g5, g5.command, 200, { changed: true, version: 9 }).state;
    expect(s5.entries.m1).toEqual([9]);
    expect(sentCommand(u5, s5.entries)).toEqual({ type: "undo", matchId: "m1", entryVersion: 9 });
    expect(canUndo(s5.entries, s5.queue, "m1")).toBe(false);
  });
});

describe("resend and the Undo gate are shared by helper.js and the model (2)", () => {
  it("resendEntry clears stuck and tries of that entry only", () => {
    const a = { ...entry("a", "goal"), stuck: true, tries: MAX_SERVER_TRIES };
    const b = { ...entry("b", "goal", "m2"), tries: 3 };
    const state = { queue: [a, b], entries: {}, ...empty() };
    expect(nextSendable(state.queue)).toBe(1);
    const next = resendEntry(state, "a");
    expect(next.queue).toEqual([{ ...a, stuck: false, tries: 0 }, b]);
    expect(nextSendable(next.queue)).toBe(0);
    expect(changedKeys(state, next)).toEqual(["queue"]);
    // Another tab already sent or discarded it: nothing changes.
    expect(resendEntry(state, "gone")).toBe(state);
  });

  it("addEntry refuses an undo that the Undo button would not allow", () => {
    const state: QueueState = { queue: [], entries: {}, ...empty() };
    expect(addEntry(state, "u", { type: "undo", matchId: "m1" })).toBeNull();
    const goal = addEntry(state, "g", { type: "goal", matchId: "m1" });
    expect(goal?.queue.map((e) => e.clientId)).toEqual(["g"]);
    const undo = goal ? addEntry(goal, "u", { type: "undo", matchId: "m1" }) : null;
    expect(undo?.queue.map((e) => [e.clientId, e.after])).toEqual([
      ["g", []],
      ["u", ["g"]],
    ]);
    // One goal covers one undo: a second undo is refused.
    expect(undo ? addEntry(undo, "u2", { type: "undo", matchId: "m1" }) : 0).toBeNull();
  });

  it("the model refuses an undo after a discarded undo and resends a stuck entry", async () => {
    const { cookie } = await signInAs();
    const slug = "fix8-gates";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    expect(() => phone.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    expect(phone.queue[0]?.stuck).toBe(true);
    phone.resend(0);
    expect(phone.queue[0]).toMatchObject({ stuck: false, tries: 0 });
    expect((await phone.sendFirst())?.status).toBe(200);
    expect(phone.mayUndo(matchId)).toBe(true);
    // The undo is lost and discarded: the page forgets its entries, Undo is off.
    phone.enqueue({ type: "undo", matchId });
    phone.discardFirst();
    expect(phone.mayUndo(matchId)).toBe(false);
    expect(() => phone.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
  });
});

/** Two tabs of one phone on one stored state, as helper.js keeps it in localStorage. */
function sharedStore(initial: QueueState) {
  const data = new Map<StateKey, unknown>(Object.entries(initial) as [StateKey, unknown][]);
  const writes: StateKey[] = [];
  return {
    load: (): QueueState => ({
      queue: data.get("queue") as QueueState["queue"],
      entries: data.get("entries") as QueueState["entries"],
      discarded: data.get("discarded") as QueueState["discarded"],
      notSent: data.get("notSent") as QueueState["notSent"],
    }),
    save: (key: StateKey, value: unknown) => {
      writes.push(key);
      data.set(key, value);
    },
    writes,
  };
}

describe("only the changed parts of the state are written (3)", () => {
  it("an answer in one tab does not overwrite the other tab's fresh record", () => {
    const g = entry("g", "goal");
    const store = sharedStore({ queue: [g], entries: { m1: [1] }, ...empty() });
    // Tab A loads the state for the answer to g.
    const before = store.load();
    // Tab B writes in the same moment: a discarded entry and an entry of the "not sent" list.
    store.save("discarded", { m2: ["x"] });
    store.save("notSent", [{ clientId: "u9", command: { type: "undo", matchId: "m2" } }]);
    const after = applyAnswer(before, g, g.command, 200, { changed: true, version: 2 }).state;
    saveChanged(store, before, after);
    expect(store.writes.slice(2)).toEqual(["queue", "entries"]);
    expect(store.load()).toEqual({
      queue: [],
      entries: { m1: [1, 2] },
      discarded: { m2: ["x"] },
      notSent: [{ clientId: "u9", command: { type: "undo", matchId: "m2" } }],
    });
  });

  it("names the parts each action changes", () => {
    const g = { ...entry("g", "goal"), stuck: true };
    const state: QueueState = { queue: [g], entries: { m1: [1] }, ...empty() };
    expect(changedKeys(state, state)).toEqual([]);
    expect(changedKeys(state, applyAnswer(state, g, g.command, 500, {}).state)).toEqual(["queue"]);
    expect(changedKeys(state, applyAnswer(state, g, g.command, 0, null).state)).toEqual([]);
    expect(changedKeys(state, discardEntry(state, g).state)).toEqual(["queue", "discarded"]);
    const added = addEntry(state, "g2", { type: "goal", matchId: "m1" });
    expect(added ? changedKeys(state, added) : null).toEqual(["queue"]);
  });
});

describe("closing the not-sent list removes only what this tab showed (4)", () => {
  it("keeps an entry that another tab added after this tab rendered the list", () => {
    const u1 = { clientId: "u1", command: { type: "undo", matchId: "m1" } };
    const u2 = { clientId: "u2", command: { type: "undo", matchId: "m2" } };
    const shown = [u1];
    expect(closeNotSent([u1, u2], shown)).toEqual([u2]);
    expect(closeNotSent([u1], shown)).toEqual([]);
    expect(closeNotSent([], shown)).toEqual([]);
  });
});

describe("connection state of the helper page (6)", () => {
  it("does not show Live while the browser is offline or the last command got no answer", () => {
    expect(connectionState("online", true, undefined)).toBe("online");
    expect(connectionState("online", false, undefined)).toBe("offline");
    expect(connectionState("online", true, 0)).toBe("offline");
    // A server error is an answer: the network works.
    expect(connectionState("online", true, 503)).toBe("online");
    expect(connectionState("connecting", true, undefined)).toBe("connecting");
    expect(connectionState("linkRevoked", false, 0)).toBe("linkRevoked");
  });
});

describe("queued wording by why the queue waits (7)", () => {
  it("says 'sent again' after a server answer and 'waits for the network' otherwise", () => {
    expect(queuedKey(1, undefined)).toBe("queuedOne");
    expect(queuedKey(2, 0)).toBe("queued");
    expect(queuedKey(1, 500)).toBe("resendingOne");
    expect(queuedKey(3, 429)).toBe("resending");
    expect(queuedKey(1, 409)).toBe("resendingOne");
  });

  it("has its own text in both catalogs", () => {
    expect(de.ui.helper.resendingOne).toBe("1 Eingabe wird erneut gesendet.");
    expect(de.ui.helper.resending).toContain("{n}");
    expect(en.ui.helper.resendingOne).toBe("1 entry is being sent again.");
    expect(de.ui.helper.resending).not.toBe(de.ui.helper.queued);
    expect(en.ui.helper.resending).not.toBe(en.ui.helper.queued);
  });
});

describe("match cards point to the lists of entries that are not sent (8)", () => {
  it("marks stuck matches, the entries behind them and the not-sent list per match", () => {
    const stuck = { ...entry("g1", "goal", "m1"), stuck: true };
    const behind = entry("g2", "goal", "m1");
    const other = entry("g3", "goal", "m2");
    const notSent = [
      { clientId: "u1", command: { type: "undo", matchId: "m3" } },
      { clientId: "u2", command: { type: "undo", matchId: "m1" } },
    ];
    const marks = notSentMarks([stuck, behind, other], notSent);
    expect([...marks].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ["m1", "stuck"],
      ["m3", "notSent"],
    ]);
    expect(notSentMarks([other], []).size).toBe(0);
  });

  it("the helper page has anchors for both lists and the card note text", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix8-page");
    const html = await (await call(`/h/${token}`)).text();
    expect(html).toMatch(/id="stuck"[^>]*data-slot="stuck"/);
    expect(html).toMatch(/id="not-sent"[^>]*data-slot="not-sent"/);
    expect(de.ui.helper.cardNotSent).toBe("Nicht gesendet, siehe Liste");
    expect(en.ui.helper.cardNotSent).toBe("Not sent, see the list");
  });
});

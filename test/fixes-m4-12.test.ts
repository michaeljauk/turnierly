/**
 * Fix round 12 (findings of the cold review of round 11):
 * - M1: a helper undo with `entryVersion` takes back only that version. When a newer own entry
 *   that `after` excuses (a discarded entry the room stored late) is the newest, the room refuses
 *   with `undoNotNewest` instead of taking that entry back. A narrowed undo (no `entryVersion`)
 *   names its entry only through a one-item `after`. A late stored answer does not change what
 *   the queued undos of the match name.
 * - M2: a socket that closes without a final code reports "connecting" while polls get answers,
 *   "offline" only after a poll without an answer or while the browser is offline.
 * - L2: own-entry lists from storage are sorted on every read.
 * The probes and the control of the review are kept here as permanent tests.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectLive } from "../public/js/live.js";
import {
  applyAnswer,
  connectionState,
  MAX_SERVER_TRIES,
  normaliseEntries,
  type QueueState,
  requestBody,
  sentCommand,
  sortedEntriesStore,
  UNDONE_KEY,
} from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

type Body = { changed?: boolean; version?: number; code?: string; data?: { undid?: number } };

async function cupPhone(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug);
  const matchId = "A-r1-1";
  const phone = new HelperPhone(token, "phone-a");
  phone.enqueue({ type: "startMatch", matchId });
  await phone.sendFirst();
  return { cookie, token, matchId, phone, slug };
}

async function score(cookie: string, slug: string, matchId: string) {
  const snap = await json<AdminSnapshot>(
    await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
  );
  return snap.state.matches.find((m) => m.id === matchId)?.score;
}

/**
 * Queue d (home goal), e (away goal), u (undo, pressed after e: the helper means e). d gets
 * server errors and the helper discards it; u does not rest on d (e covers it), so it is not
 * narrowed. Tab B still has a request for d in flight; it reaches the room after e.
 */
async function discardedStoredAfterE(slug: string, withLateRequest = true) {
  const ctx = await cupPhone(slug);
  const { token, matchId, phone } = ctx;
  const d = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
  phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
  const u = phone.enqueue({ type: "undo", matchId });
  const dBody = requestBody(d, sentCommand(d, phone.entries));
  for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
  phone.discardFirst();
  expect(phone.queue.map((x) => x.target)).toEqual([undefined, undefined]);
  const e = await phone.sendFirst();
  const eVersion = (await json<Body>(e as Response)).version as number;
  let lateBody: Body | undefined;
  if (withLateRequest) {
    const late = await call(`/api/v1/helper/${token}/commands`, { body: dBody });
    expect(late.status).toBe(200);
    lateBody = await json<Body>(late.clone());
    expect(lateBody.version).toBeGreaterThan(eVersion);
  }
  return { ...ctx, d, u, eVersion, dVersion: lateBody?.version, lateBody };
}

describe("an undo after a discarded entry that the room stored late (M1)", () => {
  // The review probe expected u to take back e (undid 9). The room takes back only the newest
  // entry of a match, and d is newer, so it cannot take back e alone: the safe outcome of
  // invariant 1 ("takes back e or refuses, never d") is the refusal.
  it("u is refused and takes back nothing, not the discarded d (probe_discardedLateTakesWrongEntry)", async () => {
    const { cookie, slug, matchId, phone, eVersion } = await discardedStoredAfterE("fix12-late-a");
    expect(sentCommand(phone.next(), phone.entries).entryVersion).toBe(eVersion);
    const res = await phone.sendFirst();
    const body = await json<Body>(res as Response);
    expect({ status: res?.status, code: body.code, undid: body.data?.undid }).toEqual({
      status: 409,
      code: "undoNotNewest",
      undid: undefined,
    });
    // Both goals stay: d (home) and e (away).
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
    // The page treats it as any refused undo: own entries of the match forgotten, Undo off.
    expect(phone.queue).toEqual([]);
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("after d's late answer, u still names e (probe_discardedLateAnswerFirst)", async () => {
    const { cookie, slug, matchId, phone, d, u, eVersion, dVersion, lateBody } =
      await discardedStoredAfterE("fix12-late-b");
    phone.lateAnswer(d, d.command, 200, lateBody ?? null);
    expect(phone.entries[matchId]?.at(-1)).toBe(dVersion);
    // The review probe read the entry object that `enqueue` returned; the late answer binds u,
    // so the queue holds a new object for it. The page sends the queue entry.
    expect(phone.next().clientId).toBe(u.clientId);
    const leaves = sentCommand(phone.next(), phone.entries);
    expect(leaves.entryVersion).toBe(eVersion);
    // The room refuses it: d is newer. d is not taken back in e's place.
    const res = await phone.sendFirst();
    expect((await json<Body>(res as Response)).code).toBe("undoNotNewest");
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("control: without tab B's request u takes back e (control_discardedNotStored)", async () => {
    const { phone, eVersion } = await discardedStoredAfterE("fix12-late-c", false);
    const res = await phone.sendFirst();
    const body = await json<Body>(res as Response);
    expect(body.data?.undid).toBe(eVersion);
  });
});

describe("a helper undo without entryVersion names its entry only through a one-item after (M1)", () => {
  async function twoGoals(slug: string) {
    const ctx = await cupPhone(slug);
    const { token, matchId } = ctx;
    const send = (body: object) => call(`/api/v1/helper/${token}/commands`, { body });
    await send({ type: "goal", matchId, side: "home", delta: 1, clientId: "phone-x-0001" });
    await send({ type: "goal", matchId, side: "away", delta: 1, clientId: "phone-d-0001" });
    return { ...ctx, send };
  }

  it("an after with the target and another client id is refused", async () => {
    const { cookie, slug, matchId, send } = await twoGoals("fix12-narrow-two");
    const res = await send({
      type: "undo",
      matchId,
      clientId: "phone-u-0001",
      after: ["phone-x-0001", "phone-d-0001"],
    });
    expect({ status: res.status, code: (await json<Body>(res)).code }).toEqual({
      status: 409,
      code: "notYourEntry",
    });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 1 });
  });

  it("an after with another own client id only is refused", async () => {
    const { matchId, send } = await twoGoals("fix12-narrow-other");
    const res = await send({
      type: "undo",
      matchId,
      clientId: "phone-u-0001",
      after: ["phone-x-0001"],
    });
    expect((await json<Body>(res)).code).toBe("notYourEntry");
  });

  it("control: an after with only the newest entry's client id takes it back", async () => {
    const { cookie, slug, matchId, send } = await twoGoals("fix12-narrow-one");
    const res = await send({
      type: "undo",
      matchId,
      clientId: "phone-u-0001",
      after: ["phone-d-0001"],
    });
    expect(res.status).toBe(200);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });

  it("an undo without a version that is not narrowed leaves without after", () => {
    const plain = { clientId: "u", command: { type: "undo", matchId: "m1" }, after: ["x", "d"] };
    expect(requestBody(plain, plain.command)).toEqual({
      type: "undo",
      matchId: "m1",
      clientId: "u",
    });
    const narrowed = { ...plain, after: ["d"], target: "d" };
    expect(requestBody(narrowed, narrowed.command)).toEqual({
      type: "undo",
      matchId: "m1",
      clientId: "u",
      after: ["d"],
    });
    const versioned = { type: "undo", matchId: "m1", entryVersion: 4 };
    expect(requestBody(plain, versioned).after).toEqual(["x", "d"]);
  });
});

describe("a late stored answer keeps what the queued undos name (M1, pure policy)", () => {
  const undo = (clientId: string, extra: object = {}) => ({
    clientId,
    command: { type: "undo", matchId: "m1", ...extra },
    after: [] as string[],
  });
  const goal = (clientId: string) => ({
    clientId,
    command: { type: "goal", matchId: "m1" },
    after: [] as string[],
  });
  const late = { clientId: "d", command: { type: "goal", matchId: "m1" }, after: [] };
  const version = (e: { command: object }) => (e.command as { entryVersion?: number }).entryVersion;

  it("binds each uncovered undo to the version it named before the answer", () => {
    const s: QueueState = {
      queue: [undo("u1"), goal("x"), undo("u2"), undo("u3")],
      entries: { m1: [5, 9] },
      discarded: {},
      notSent: [],
    };
    const next = applyAnswer(s, late, late.command, 200, { changed: true, version: 10 });
    expect(next.state.entries.m1).toEqual([5, 9, 10]);
    expect(next.state.queue.map((e) => [e.clientId, version(e)])).toEqual([
      ["u1", 9],
      ["x", undefined],
      ["u2", undefined], // covered by x: it leaves with x's version
      ["u3", 5],
    ]);
  });

  it("skips versions that bound undos name already, and the narrowed undo of the late entry", () => {
    const s: QueueState = {
      queue: [undo("u1", { entryVersion: 9 }), undo("u2"), { ...undo("u3"), target: "d" }],
      entries: { m1: [5, 9] },
      discarded: {},
      notSent: [],
    };
    const next = applyAnswer(s, late, late.command, 200, { changed: true, version: 10 });
    expect(next.state.queue.map((e) => [e.clientId, version(e), e.target])).toEqual([
      ["u1", 9, undefined],
      ["u2", 5, undefined],
      ["u3", 10, undefined],
    ]);
  });

  it("an answer to an entry still in the queue binds nothing", () => {
    const x = goal("x");
    const s: QueueState = {
      queue: [x, undo("u1")],
      entries: { m1: [5] },
      discarded: {},
      notSent: [],
    };
    const next = applyAnswer(s, x, x.command, 200, { changed: true, version: 10 });
    expect(next.state.queue.map((e) => [e.clientId, version(e)])).toEqual([["u1", undefined]]);
  });
});

describe("own-entry lists from storage are sorted on read (L2)", () => {
  it("the store sorts each match list and keeps the taken-back list as stored", () => {
    let saved: unknown;
    const raw = { "A-r1-1": [12, 9, 10], "A-r1-2": [3, 4], [UNDONE_KEY]: [8, 2] };
    const store = sortedEntriesStore({ load: () => raw, save: (v) => (saved = v) });
    const loaded = store.load();
    expect(loaded).toEqual({ "A-r1-1": [9, 10, 12], "A-r1-2": [3, 4], [UNDONE_KEY]: [8, 2] });
    expect(loaded["A-r1-2"]).toBe(raw["A-r1-2"]);
    store.save(loaded);
    expect(saved).toBe(loaded);
  });

  it("sorted lists stay the same object", () => {
    const raw = { "A-r1-1": [1, 2, 3] };
    expect(normaliseEntries(raw)).toBe(raw);
  });
});

describe("live state on a network that blocks the WebSocket upgrade (M2)", () => {
  /** A browser socket on such a network: the constructor works, then error and close 1006. */
  class FailingSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static all: FailingSocket[] = [];
    readyState = 0;
    private listeners = new Map<string, ((event: unknown) => void)[]>();
    constructor(public url: URL) {
      FailingSocket.all.push(this);
    }
    addEventListener(type: string, fn: (event: unknown) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    emit(type: string, event: unknown = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    send() {}
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit("close", { code: 1006 });
    }
    fail() {
      this.emit("error");
    }
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function setUp(fetchImpl: () => Promise<Response>, online = true) {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FailingSocket);
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("location", { href: "https://turnierwand.example/h/x", protocol: "https:" });
    vi.stubGlobal("navigator", { onLine: online });
    vi.stubGlobal("fetch", fetchImpl);
    FailingSocket.all = [];
    const statuses: string[] = [];
    const live = connectLive({
      wsPath: "/ws",
      pollPath: "/state",
      version: 1,
      onSnapshot: () => {},
      onStatus: (state) => statuses.push(state),
    });
    return { statuses, live };
  }

  it("HTTP works: the header never says offline (probe_blockedUpgradeShowsOffline)", async () => {
    const { statuses, live } = setUp(async () => new Response(null, { status: 304 }));
    FailingSocket.all[0]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("connecting"); // first close: the poll answered
    // The reconnect after 1 to 2 seconds fails the same way.
    await vi.advanceTimersByTimeAsync(2100);
    expect(FailingSocket.all.length).toBe(2);
    FailingSocket.all[1]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    // The helper header (`connectionState`, last command answered) after this close:
    const last = statuses.at(-1) ?? "";
    const header = connectionState(last, true, undefined);
    await vi.advanceTimersByTimeAsync(1000);
    const later = statuses.at(-1);
    live.close();
    expect({ last, header, later, sockets: FailingSocket.all.length }).toEqual({
      last: "connecting",
      header: "connecting",
      later: "connecting",
      sockets: 2,
    });
    expect(statuses).not.toContain("offline");
  });

  it("control: without an answer to the poll, the next close says offline", async () => {
    const { statuses, live } = setUp(async () => {
      throw new TypeError("no network");
    });
    FailingSocket.all[0]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("offline"); // the poll got no answer
    await vi.advanceTimersByTimeAsync(2100);
    FailingSocket.all[1]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    const last = statuses.at(-1);
    live.close();
    expect(last).toBe("offline");
  });

  it("a browser that says it is offline makes a close say offline", async () => {
    const { statuses, live } = setUp(async () => new Response(null, { status: 304 }), false);
    FailingSocket.all[0]?.fail();
    const atClose = statuses.at(-1);
    live.close();
    expect(atClose).toBe("offline");
  });
});

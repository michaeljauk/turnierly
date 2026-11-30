/**
 * Fix round 11 (findings of the cold review of round 10):
 * - M1: a queued undo bound to an entry's version is unbound again when an earlier own undo took
 *   back that entry, so it names the newest own entry left instead of being refused as stale.
 * - M2: own entries are kept sorted by version, so an undo after a late answer names the newest
 *   own entry, not the entry whose answer arrived last.
 * - L1: a poll that got an answer reports "connecting" without an open socket, never "offline".
 * The probes and controls of the review are kept here as permanent tests.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectLive } from "../public/js/live.js";
import {
  applyAnswer,
  canUndo,
  discardEntry,
  forgetEntry,
  MAX_OWN_ENTRIES,
  MAX_SERVER_TRIES,
  outgoing,
  type QueueState,
  rememberEntry,
  requestBody,
  sentCommand,
} from "../public/js/policy.js";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

type Body = { changed?: boolean; version?: number; code?: string; data?: { undid?: number } };

const undid = async (res: Response | undefined) => {
  const body = res ? await json<Body>(res.clone()) : {};
  return { status: res?.status, undid: body.data?.undid, code: body.code };
};

async function cupPhone(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug);
  const matchId = "A-r1-1";
  const phone = new HelperPhone(token, "phone-a");
  phone.enqueue({ type: "startMatch", matchId });
  await phone.sendFirst();
  return { cookie, token, matchId, phone };
}

describe("a bound undo whose entry an earlier own undo took back (M1)", () => {
  /**
   * Queue d, g7, u1, u2: u1 means g7, u2 means d. d gets server errors; tab B still has a
   * request for d in flight. Tab A discards d (u2 is narrowed to d) and sends g7. Tab B's request
   * for d reaches the room only after g7, and its answer arrives late in tab A.
   */
  async function overtake(slug: string) {
    const ctx = await cupPhone(slug);
    const { token, matchId, phone } = ctx;
    const d = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    phone.enqueue({ type: "undo", matchId });
    const dBody = requestBody(d, sentCommand(d, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    phone.discardFirst();
    expect(phone.queue.map((e) => e.target)).toEqual([undefined, undefined, d.clientId]);
    const g7 = await phone.sendFirst();
    expect(g7?.status).toBe(200);
    const g7Version = (await json<Body>(g7 as Response)).version;
    const late = await call(`/api/v1/helper/${token}/commands`, { body: dBody });
    expect(late.status).toBe(200);
    const lateBody = await json<Body>(late.clone());
    expect(lateBody.version).toBeGreaterThan(g7Version ?? Infinity);
    phone.lateAnswer(d, d.command, 200, lateBody);
    // u2 is bound to d's version now.
    expect(phone.queue[1]?.command.entryVersion).toBe(lateBody.version);
    return { ...ctx, dVersion: lateBody.version, g7Version };
  }

  // Round 12 (M1 of the round-11 review) rebuilt the four tests below. In round 11, u1 left with
  // the newest own version, d's, and took back d, although the helper meant g7; u2 was then
  // unbound and took back g7. Now the late answer binds u1 to g7, the version it named before,
  // and the room takes back only that version: u1 is refused (`undoNotNewest`) because d is
  // newer, and u2, bound to d, takes back d. g7 stays; nothing takes back an entry not meant.
  it("u1 is refused instead of taking back d, u2 takes back d (probe_boundUndoOvertake)", async () => {
    const { phone, matchId, dVersion, g7Version } = await overtake("fix11-overtake");
    // u1 keeps the version it named before d's late answer: g7.
    expect(sentCommand(phone.next(), phone.entries).entryVersion).toBe(g7Version);
    const first = await undid(await phone.sendFirst());
    expect(first).toEqual({ status: 409, undid: undefined, code: "undoNotNewest" });
    // u2 stays bound to d's version.
    expect(phone.queue[0]?.command.entryVersion).toBe(dVersion);
    const second = await undid(await phone.sendFirst());
    expect(second).toEqual({ status: 200, undid: dVersion, code: undefined });
    expect(phone.queue).toEqual([]);
    expect(phone.entries[matchId]).toEqual([]);
  });

  it("u2 is stored after u1's refusal, not refused as stale (probe_boundUndoOvertakeCode)", async () => {
    const { cookie, phone, matchId, dVersion } = await overtake("fix11-overtake-code");
    await phone.sendFirst();
    expect(await undid(await phone.sendFirst())).toEqual({
      status: 200,
      undid: dVersion,
      code: undefined,
    });
    // d (home) is gone, g7 (away) stays.
    const snap = await json<{ state: { matches: { id: string; score: object }[] } }>(
      await call(`/api/v1/admin/tournaments/fix11-overtake-code/state`, { cookie }),
    );
    expect(snap.state.matches.find((m) => m.id === matchId)?.score).toEqual({ home: 0, away: 1 });
  });

  it("Undo is off after u1's refusal (probe_boundUndoOvertakeButton)", async () => {
    const { phone, matchId, dVersion } = await overtake("fix11-overtake-button");
    await phone.sendFirst(); // u1 is refused: the page forgets its own entries of the match
    expect(phone.entries[matchId]).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
    expect(() => phone.enqueue({ type: "undo", matchId })).toThrow();
    const u2 = await undid(await phone.sendFirst());
    expect(u2).toEqual({ status: 200, undid: dVersion, code: undefined });
    expect(phone.dropped).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("control: unbound as in round 11, u1 names d's version (control_overtakeUnbound)", async () => {
    const { phone, dVersion } = await overtake("fix11-overtake-unbound");
    const u1 = phone.queue[0];
    if (!u1) throw new Error("no u1");
    const { entryVersion: _v, ...unbound } = u1.command;
    phone.queue = [{ ...u1, command: unbound as typeof u1.command }, ...phone.queue.slice(1)];
    // Without the binding the late version is the newest own entry, and the room takes back the
    // version an undo names: the binding is what keeps u1 on g7.
    expect(sentCommand(phone.next(), phone.entries).entryVersion).toBe(dVersion);
    expect((await undid(await phone.sendFirst())).undid).toBe(dVersion);
  });
});

describe("unbinding in the pure policy (M1)", () => {
  const e = (clientId: string, type: string, extra: object = {}) => ({
    clientId,
    command: { type, matchId: "m1" },
    after: [] as string[],
    ...extra,
  });
  const bound = (clientId: string, version: number) => ({
    clientId,
    command: { type: "undo", matchId: "m1", entryVersion: version },
    after: ["d"],
  });

  it("an undo answer with `undid` unbinds only the queued undo bound to that version", () => {
    const u1 = e("u1", "undo");
    const s: QueueState = {
      queue: [u1, bound("u2", 10), bound("u3", 11)],
      entries: { m1: [9, 10, 11] },
      discarded: {},
      notSent: [],
    };
    const sent = { type: "undo", matchId: "m1", entryVersion: 10 };
    const next = applyAnswer(s, u1, sent, 200, { changed: true, version: 12, data: { undid: 10 } });
    expect(next.state.queue.map((x) => [x.clientId, x.command])).toEqual([
      ["u2", { type: "undo", matchId: "m1" }],
      ["u3", { type: "undo", matchId: "m1", entryVersion: 11 }],
    ]);
    expect(next.state.entries.m1).toEqual([9, 11]);
  });

  it("an undo answer without a stored version unbinds nothing", () => {
    const u1 = e("u1", "undo");
    const s: QueueState = {
      queue: [u1, bound("u2", 10)],
      entries: { m1: [9, 10] },
      discarded: {},
      notSent: [],
    };
    const sent = { type: "undo", matchId: "m1", entryVersion: 10 };
    const next = applyAnswer(s, u1, sent, 200, { changed: false, data: { undid: 10 } });
    expect(next.state.queue[0]?.command).toEqual({ type: "undo", matchId: "m1", entryVersion: 10 });
  });

  it("a result answer leaves a bound undo alone", () => {
    const g = e("g", "goal");
    const s: QueueState = {
      queue: [g, bound("u2", 10)],
      entries: { m1: [10] },
      discarded: {},
      notSent: [],
    };
    const next = applyAnswer(s, g, g.command, 200, { changed: true, version: 11 });
    expect(next.state.queue[0]?.command).toEqual({ type: "undo", matchId: "m1", entryVersion: 10 });
  });

  it("control_twoTabsBindAndDiscard: tab B discards with the state tab A wrote", () => {
    const d = e("d", "goal", { stuck: true });
    const u = e("u", "undo", { after: ["d"] });
    const s0: QueueState = { queue: [d, u], entries: {}, discarded: {}, notSent: [] };
    const s1 = discardEntry(s0, d).state; // tab A
    const g = e("g", "goal", { stuck: true });
    const s2 = { ...s1, queue: [...s1.queue, g] };
    const s3 = applyAnswer(s2, d, d.command, 200, { changed: true, version: 5 }).state; // tab B late
    const s4 = discardEntry(s3, g); // tab A, stale button on g
    expect(s4.dropped).toEqual([]);
    expect(s4.state.queue.map((x) => [x.clientId, x.command])).toEqual([
      ["u", { type: "undo", matchId: "m1", entryVersion: 5 }],
    ]);
    expect(canUndo(s4.state.entries, s4.state.queue, "m1")).toBe(false);
  });
});

describe("bound undo refused by the room", () => {
  it("control_boundRefused: Undo off afterwards, a new goal makes it work again", async () => {
    const slug = "fix11-bound-refused";
    const { cookie, token, matchId, phone } = await cupPhone(slug);
    const d = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    const dBody = requestBody(d, sentCommand(d, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    const late = await call(`/api/v1/helper/${token}/commands`, { body: dBody });
    const lateBody = await json<Body>(late.clone());
    phone.discardFirst();
    phone.lateAnswer(d, d.command, 200, lateBody);
    expect(phone.queue[0]?.command.entryVersion).toBe(lateBody.version);
    // Reload: the stored queue keeps the binding.
    phone.queue = JSON.parse(JSON.stringify(phone.queue));
    expect(phone.queue[0]?.command.entryVersion).toBe(lateBody.version);
    // The organiser takes back d first.
    const org = await command(cookie, slug, { type: "undo", matchId });
    expect(org.status).toBe(200);
    const refused = await undid(await phone.sendFirst());
    expect(refused.status).toBe(409);
    expect(phone.queue).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await phone.sendFirst();
    expect(phone.mayUndo(matchId)).toBe(true);
    phone.enqueue({ type: "undo", matchId });
    expect((await undid(await phone.sendFirst())).status).toBe(200);
  });

  it("control_boundOtherTabUndo: an organiser goal after d makes the bound undo refuse", async () => {
    const slug = "fix11-bound-org";
    const { cookie, token, matchId, phone } = await cupPhone(slug);
    const d = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    const dBody = requestBody(d, sentCommand(d, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    const late = await call(`/api/v1/helper/${token}/commands`, { body: dBody });
    const lateBody = await json<Body>(late.clone());
    phone.discardFirst();
    phone.lateAnswer(d, d.command, 200, lateBody);
    expect(
      (await command(cookie, slug, { type: "goal", matchId, side: "away", delta: 1 })).status,
    ).toBe(200);
    const res = await undid(await phone.sendFirst());
    expect(res.status).toBe(409);
  });
});

describe("own entries sorted by version (M2)", () => {
  it("an undo after a late answer names the newest own entry (probe_lateAnswerOrder)", async () => {
    const { token, matchId, phone } = await cupPhone("fix11-order");
    const d = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    const dBody = requestBody(d, sentCommand(d, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    // Tab B's request for d is stored; its answer is still on the way.
    const late = await call(`/api/v1/helper/${token}/commands`, { body: dBody });
    const lateBody = await json<Body>(late.clone());
    phone.discardFirst();
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    const g7 = await phone.sendFirst();
    const g7Version = (await json<Body>(g7 as Response)).version;
    expect(g7Version).toBeGreaterThan(lateBody.version ?? Infinity);
    phone.lateAnswer(d, d.command, 200, lateBody);
    // The start entry comes first; d's late answer goes before g7, by version.
    expect(phone.entries[matchId]?.slice(-2)).toEqual([lateBody.version, g7Version]);
    expect(phone.mayUndo(matchId)).toBe(true);
    const u = phone.enqueue({ type: "undo", matchId });
    const leaves = sentCommand(u, phone.entries);
    const res = await undid(await phone.sendFirst());
    expect({ leaves: leaves.entryVersion, res }).toEqual({
      leaves: g7Version,
      res: { status: 200, undid: g7Version, code: undefined },
    });
  });

  it("rememberEntry inserts a late older version at its place", () => {
    let entries: Record<string, number[]> = {};
    for (const v of [10, 7, 12, 9]) entries = rememberEntry(entries, "m1", v);
    expect(entries.m1).toEqual([7, 9, 10, 12]);
    // A version that is already known stays out.
    expect(rememberEntry(entries, "m1", 9)).toBe(entries);
  });

  it("outgoing, forgetEntry without undid and the cap all use the highest versions", () => {
    let entries: Record<string, number[]> = {};
    entries = rememberEntry(entries, "m1", 10);
    entries = rememberEntry(entries, "m1", 9);
    expect(outgoing({ type: "undo", matchId: "m1" }, entries)).toEqual({
      type: "undo",
      matchId: "m1",
      entryVersion: 10,
    });
    expect(forgetEntry(entries, "m1").m1).toEqual([9]);
    // A full list drops the oldest version, also when the newcomer is older than the rest.
    let full: Record<string, number[]> = {};
    for (let v = 100; v < 100 + MAX_OWN_ENTRIES; v += 1) full = rememberEntry(full, "m1", v);
    const late = rememberEntry(full, "m1", 50);
    expect(late.m1).toHaveLength(MAX_OWN_ENTRIES);
    expect(late.m1?.at(-1)).toBe(100 + MAX_OWN_ENTRIES - 1);
    expect(late.m1?.[0]).toBe(100);
  });

  it("control: outgoing takes the last list item, which the sorted list makes the newest", () => {
    expect(outgoing({ type: "undo", matchId: "m1" }, { m1: [9, 10] })).toEqual({
      type: "undo",
      matchId: "m1",
      entryVersion: 10,
    });
  });
});

describe("live status after a poll without an open socket (L1)", () => {
  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static all: FakeSocket[] = [];
    readyState = 0;
    private listeners = new Map<string, ((event: unknown) => void)[]>();
    constructor(public url: URL) {
      FakeSocket.all.push(this);
    }
    addEventListener(type: string, fn: (event: unknown) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    emit(type: string, event: unknown = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    send() {}
    close() {
      this.readyState = FakeSocket.CLOSING;
    }
    open() {
      this.readyState = FakeSocket.OPEN;
      this.emit("open");
    }
  }

  /** A network that blocks WebSocket: the constructor throws. */
  class BlockedSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor() {
      throw new Error("blocked");
    }
  }

  let answer: () => Promise<Response> = async () => new Response(null, { status: 304 });

  function stubPage(socket: unknown = FakeSocket) {
    vi.stubGlobal("WebSocket", socket);
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("location", { href: "https://turnierwand.example/t/x", protocol: "https:" });
    vi.stubGlobal("fetch", () => answer());
    FakeSocket.all = [];
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    answer = async () => new Response(null, { status: 304 });
  });

  const start = (statuses: string[]) =>
    connectLive({
      wsPath: "/ws",
      pollPath: "/state",
      version: 1,
      onSnapshot: () => {},
      onStatus: (state) => statuses.push(state),
    });

  it("a poll that gets an answer during the reconnect wait reports connecting", async () => {
    const statuses: string[] = [];
    stubPage();
    const live = start(statuses);
    FakeSocket.all[0]?.open();
    // Round 12 (M2): a close reports "offline" only after a poll without an answer, so the test
    // makes one poll fail first. Round 11 expected "offline" from the close alone.
    answer = async () => {
      throw new TypeError("no network");
    };
    await live.refresh();
    answer = async () => new Response(null, { status: 304 });
    FakeSocket.all[0]?.emit("close", { code: 1006 });
    expect(statuses.at(-1)).toBe("offline");
    await live.refresh();
    expect(live.connected).toBe(false);
    expect(FakeSocket.all.length).toBe(1);
    expect(statuses.at(-1)).toBe("connecting");
    live.close();
  });

  it("a poll that gets an answer on a network that blocks WebSocket reports connecting", async () => {
    const statuses: string[] = [];
    stubPage(BlockedSocket);
    const live = start(statuses);
    await live.refresh();
    expect(statuses.at(-1)).toBe("connecting");
    live.close();
  });

  it("control: a poll without an answer reports offline", async () => {
    const statuses: string[] = [];
    stubPage();
    const live = start(statuses);
    FakeSocket.all[0]?.open();
    FakeSocket.all[0]?.emit("close", { code: 1006 });
    answer = async () => {
      throw new TypeError("Failed to fetch");
    };
    await live.refresh();
    expect(statuses.at(-1)).toBe("offline");
    live.close();
  });
});

describe("live timers (round-10 review)", () => {
  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static all: FakeSocket[] = [];
    readyState = 0;
    private listeners = new Map<string, ((event: unknown) => void)[]>();
    constructor(public url: URL) {
      FakeSocket.all.push(this);
    }
    addEventListener(type: string, fn: (event: unknown) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    emit(type: string, event: unknown = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    send() {}
    close() {
      this.readyState = FakeSocket.CLOSING;
    }
    open() {
      this.readyState = FakeSocket.OPEN;
      this.emit("open");
    }
  }
  const handlers = new Map<string, () => void>();

  function stubPage() {
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (type: string, fn: () => void) => handlers.set(`doc:${type}`, fn),
      removeEventListener: () => {},
    });
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => handlers.set(`win:${type}`, fn),
      removeEventListener: () => {},
    });
    vi.stubGlobal("location", { href: "https://turnierwand.example/t/x", protocol: "https:" });
    vi.stubGlobal("fetch", async () => new Response(null, { status: 304 }));
    FakeSocket.all = [];
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("no timer runs after close(), in every state (probe_closeTimers)", async () => {
    vi.useFakeTimers();
    stubPage();
    const counts: number[] = [];
    for (const step of ["open", "lost", "connecting"] as const) {
      const live = connectLive({
        wsPath: "/ws",
        pollPath: "/state",
        version: 1,
        onSnapshot: () => {},
        pingMs: 30_000,
        pongMs: 10_000,
      });
      FakeSocket.all.at(-1)?.open();
      if (step !== "open") await vi.advanceTimersByTimeAsync(40_500);
      if (step === "connecting") await vi.advanceTimersByTimeAsync(2_500);
      live.close();
      counts.push(vi.getTimerCount());
    }
    expect(counts).toEqual([0, 0, 0]);
  });

  it("a wake during the reconnect wait opens one socket, not two (probe_doubleReconnect)", async () => {
    vi.useFakeTimers();
    stubPage();
    const live = connectLive({
      wsPath: "/ws",
      pollPath: "/state",
      version: 1,
      onSnapshot: () => {},
      pingMs: 30_000,
      pongMs: 10_000,
    });
    FakeSocket.all[0]?.open();
    await vi.advanceTimersByTimeAsync(40_100); // heartbeat gives up, reconnect scheduled
    handlers.get("win:online")?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(FakeSocket.all.length).toBe(2);
    live.close();
  });
});

describe("client ids of refused commands (docs/api.md)", () => {
  it("a refused goal, resent with its id after the start, is stored (control_refusedKeepsNoId)", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix11-refused-id");
    const path = `/api/v1/helper/${token}/commands`;
    const goal = { type: "goal", matchId: "A-r1-1", side: "home", delta: 1, clientId: "goal-1234" };
    const first = await call(path, { body: goal });
    expect(first.status).toBeGreaterThanOrEqual(400);
    const start = await call(path, { body: { type: "startMatch", matchId: "A-r1-1" } });
    expect(start.status).toBe(200);
    const again = await call(path, { body: goal });
    const body = await json<Body & { data?: { duplicate?: boolean } }>(again);
    const outcome = {
      status: again.status,
      changed: body.changed,
      duplicate: body.data?.duplicate,
    };
    expect(outcome).toEqual({ status: 200, changed: true, duplicate: undefined });
  });
});

/**
 * Fix round 10: helper requests work without `AbortSignal.timeout` (M1 of the cold review of
 * round 9), a released undo stays bound to its entry when another entry of the match is
 * discarded later (L1), and a poll reports "online" only with an open socket (L2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLive } from "../public/js/live.js";
import { requestJson } from "../public/js/net.js";
import {
  applyAnswer,
  canUndo,
  discardEntry,
  MAX_SERVER_TRIES,
  type QueueState,
  requestBody,
  sentCommand,
  UNDONE_KEY,
} from "../public/js/policy.js";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

const entry = (clientId: string, type: string, matchId = "m1") => ({
  clientId,
  command: { type, matchId },
  after: [] as string[],
});

/** `AbortSignal` as Safari 15 has it: no static `timeout`. */
function stubNoAbortSignalTimeout() {
  const NoTimeout = class extends AbortSignal {};
  Object.defineProperty(NoTimeout, "timeout", { value: undefined });
  vi.stubGlobal("AbortSignal", NoTimeout);
}

describe("requestJson on a browser without AbortSignal.timeout (M1)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("probe_noAbortSignalTimeout: answers the response instead of rejecting", async () => {
    stubNoAbortSignalTimeout();
    const ok = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const outcome = await requestJson("/x", { a: 1 }, undefined, { timeoutMs: 15_000, fetch: ok })
      .then((res) => ({ resolved: res.status }))
      .catch((error: unknown) => ({ rejected: String(error) }));
    expect(outcome).toEqual({ resolved: 200 });
  });

  it("the deadline still ends a hanging request with status 0 and the code timeout", async () => {
    stubNoAbortSignalTimeout();
    const hang = ((_path: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    const res = await requestJson("/x", { a: 1 }, undefined, { timeoutMs: 20, fetch: hang });
    expect(res).toEqual({ status: 0, body: { ok: false, code: "timeout", message: "timeout" } });
  });

  it("clears the deadline timer after an answer", async () => {
    vi.useFakeTimers();
    const ok = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const res = await requestJson("/x", { a: 1 }, undefined, { timeoutMs: 15_000, fetch: ok });
    expect(res.status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("answers status 0 when building the request fails, it never rejects", async () => {
    vi.stubGlobal("AbortController", undefined);
    const ok = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const res = await requestJson("/x", { a: 1 }, undefined, { timeoutMs: 15_000, fetch: ok });
    expect(res).toEqual({ status: 0, body: { ok: false, code: "network", message: "network" } });
  });

  it("control: with AbortSignal.timeout it resolves", async () => {
    const ok = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const res = await requestJson("/x", { a: 1 }, undefined, { timeoutMs: 15_000, fetch: ok });
    expect(res.status).toBe(200);
  });
});

describe("a released undo and a later discard of the entry before it (L1)", () => {
  /** Queue g1, g2, u1, u2: u1 means g2, u2 means g1. Tab B has g1 in flight. */
  function setUp(): { s: QueueState; g1: ReturnType<typeof entry> } {
    const g1 = { ...entry("g1", "goal"), stuck: true };
    const g2 = entry("g2", "goal");
    const u1 = { ...entry("u1", "undo"), after: ["g1", "g2"] };
    const u2 = { ...entry("u2", "undo"), after: ["g1", "g2", "u1"] };
    const s0: QueueState = {
      queue: [g1, g2, u1, u2],
      entries: { m1: [3] },
      discarded: {},
      notSent: [],
    };
    const s1 = discardEntry(s0, g1).state;
    expect(s1.queue.map((e) => [e.clientId, e.target])).toEqual([
      ["g2", undefined],
      ["u1", undefined],
      ["u2", "g1"],
    ]);
    return { s: s1, g1 };
  }

  const stickG2 = (s: QueueState): QueueState => ({
    ...s,
    queue: s.queue.map((e) =>
      e.clientId === "g2" ? { ...e, tries: MAX_SERVER_TRIES, stuck: true } : e,
    ),
  });

  it("the late answer binds u2 to g1's version", () => {
    const { s, g1 } = setUp();
    const released = applyAnswer(s, g1, g1.command, 200, { changed: true, version: 7 }).state;
    const u2 = released.queue.find((e) => e.clientId === "u2");
    if (!u2) throw new Error("no u2");
    expect(u2.target).toBeUndefined();
    expect(u2.command).toEqual({ type: "undo", matchId: "m1", entryVersion: 7 });
    // A newer own entry does not change the version u2 leaves with.
    const newer = { ...released.entries, m1: [7, 9] };
    expect(sentCommand(u2, newer)).toEqual({ type: "undo", matchId: "m1", entryVersion: 7 });
    // g1 (7) is the only own entry and u2 takes it back; g2 and u1 cancel out.
    expect(canUndo(released.entries, released.queue, "m1")).toBe(false);
  });

  it("probe_releasedUndoDroppedOnLaterDiscard: u2 still takes back g1 after g2 is discarded", () => {
    const { s, g1 } = setUp();
    const released = applyAnswer(s, g1, g1.command, 200, { changed: true, version: 7 }).state;
    const after = discardEntry(stickG2(released), released.queue[0] as never);
    expect(after.dropped.map((e) => e.clientId)).toEqual([]);
    expect(after.state.queue.map((e) => e.clientId)).toEqual(["u1", "u2"]);
  });

  it("the end state: u1 narrowed to g2, u2 bound to g1's version, Undo off", () => {
    const { s, g1 } = setUp();
    const released = applyAnswer(s, g1, g1.command, 200, { changed: true, version: 7 }).state;
    const after = discardEntry(stickG2(released), released.queue[0] as never).state;
    const [u1, u2] = after.queue;
    if (!u1 || !u2) throw new Error("undos missing");
    expect({
      queue: after.queue.map((e) => [e.clientId, e.target, e.after]),
      notSent: after.notSent.map((e) => e.clientId),
      own: after.entries.m1,
      forgotten: after.entries[UNDONE_KEY],
      undo: canUndo(after.entries, after.queue, "m1"),
      u1: sentCommand(u1, after.entries),
      u2: sentCommand(u2, after.entries),
    }).toEqual({
      queue: [
        ["u1", "g2", ["g2"]],
        ["u2", undefined, ["g1"]],
      ],
      notSent: [],
      own: [],
      forgotten: [3, 7],
      // The phone forgot its own entries of the match: u2 no longer counts against them.
      undo: false,
      u1: { type: "undo", matchId: "m1" },
      u2: { type: "undo", matchId: "m1", entryVersion: 7 },
    });
    // A new goal makes Undo available: the bound u2 does not use it up.
    const g3 = entry("g3", "goal");
    expect(canUndo(after.entries, [...after.queue, g3], "m1")).toBe(true);
  });

  it("a bound undo also stays when the undo before it is discarded", () => {
    const { s, g1 } = setUp();
    const released = applyAnswer(s, g1, g1.command, 200, { changed: true, version: 7 }).state;
    const u1 = released.queue.find((e) => e.clientId === "u1");
    if (!u1) throw new Error("no u1");
    const after = discardEntry(released, u1);
    expect(after.dropped).toEqual([]);
    expect(after.state.queue.map((e) => e.clientId)).toEqual(["g2", "u2"]);
  });

  it("control: without the late answer u2 stays narrowed to g1 and is not dropped", () => {
    const { s } = setUp();
    const after = discardEntry(stickG2(s), s.queue[0] as never);
    expect(after.dropped).toEqual([]);
    expect(after.state.queue.map((e) => [e.clientId, e.target])).toEqual([
      ["u1", "g2"],
      ["u2", "g1"],
    ]);
  });

  /**
   * Phone with g1, g2, u1, u2 on one match. g1 gets server errors, tab B's request for it is
   * stored by the room, tab A discards g1 and gets tab B's answer late. Then g2 gets server
   * errors and tab A discards it too.
   */
  async function twoDiscards(slug: string, g2Reaches: boolean) {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    const g1 = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    const g2 = phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    phone.enqueue({ type: "undo", matchId });
    const g1Body = requestBody(g1, sentCommand(g1, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    const late = await call(`/api/v1/helper/${token}/commands`, { body: g1Body });
    expect(late.status).toBe(200);
    const lateBody = await json<{ changed?: boolean; version?: number }>(late.clone());
    phone.discardFirst();
    phone.lateAnswer(g1, g1.command, 200, lateBody);
    const g2Body = requestBody(g2, sentCommand(g2, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    let g2Version: number | undefined;
    if (g2Reaches) {
      const res = await call(`/api/v1/helper/${token}/commands`, { body: g2Body });
      expect(res.status).toBe(200);
      g2Version = (await json<{ version?: number }>(res)).version;
    }
    phone.discardFirst();
    expect(phone.dropped).toEqual([]);
    expect(phone.queue).toHaveLength(2);
    return { cookie, slug, phone, g1Version: lateBody.version, g2Version, matchId };
  }

  const undid = async (res: Response | undefined) => {
    const body = res ? await json<{ data?: { undid?: number } }>(res.clone()) : {};
    return { status: res?.status, undid: body.data?.undid };
  };

  it("in the room: g2 never arrived, u1 is refused and u2 takes back g1", async () => {
    const { phone, g1Version } = await twoDiscards("fix10-l1-g2-lost", false);
    expect((await phone.sendFirst())?.status).toBe(409);
    expect(await undid(await phone.sendFirst())).toEqual({ status: 200, undid: g1Version });
    expect(phone.queue).toEqual([]);
    expect(phone.dropped).toEqual([]);
  });

  it("in the room: g2 arrived, u1 takes back g2 and u2 takes back g1", async () => {
    const { phone, g1Version, g2Version } = await twoDiscards("fix10-l1-g2-stored", true);
    expect(await undid(await phone.sendFirst())).toEqual({ status: 200, undid: g2Version });
    expect(await undid(await phone.sendFirst())).toEqual({ status: 200, undid: g1Version });
    expect(phone.queue).toEqual([]);
  });

  it("in the room: the bound undo never takes back an organiser's later entry (invariant 1)", async () => {
    const { cookie, slug, phone, matchId } = await twoDiscards("fix10-l1-organiser", false);
    const organiser = await command(cookie, slug, {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
    });
    expect(organiser.status).toBe(200);
    // u1 names only g2, u2 names g1's version: the newest entry is the organiser's.
    expect((await phone.sendFirst())?.status).toBe(409);
    const res = await phone.sendFirst();
    expect(res?.status).toBe(409);
    expect(phone.queue).toEqual([]);
  });
});

describe("live status after a heartbeat timeout while the new socket hangs (L2)", () => {
  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static all: FakeSocket[] = [];
    readyState = 0;
    sent: string[] = [];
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
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.readyState = FakeSocket.CLOSING;
    }
    open() {
      this.readyState = FakeSocket.OPEN;
      this.emit("open");
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function stubPage() {
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("location", { href: "https://turnierwand.example/t/x", protocol: "https:" });
    vi.stubGlobal("fetch", async () => new Response(null, { status: 304 }));
    FakeSocket.all = [];
  }

  it("probe_pollOnlineWhileConnecting: a poll does not report online without an open socket", async () => {
    const statuses: string[] = [];
    stubPage();
    const live = connectLive({
      wsPath: "/ws",
      pollPath: "/state",
      version: 1,
      onSnapshot: () => {},
      onStatus: (state) => statuses.push(state),
      pingMs: 10,
      pongMs: 25,
    });
    FakeSocket.all[0]?.open();
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toBe("connecting");
    // Reconnect after 1-2 s; the new socket never opens (no uplink for the upgrade).
    await vi.advanceTimersByTimeAsync(2300);
    expect(FakeSocket.all.length).toBe(2);
    expect(FakeSocket.all[1]?.readyState).toBe(FakeSocket.CONNECTING);
    await live.refresh();
    expect(live.connected).toBe(false);
    expect(statuses.at(-1)).not.toBe("online");
    expect(statuses.at(-1)).toBe("connecting");
    live.close();
  });

  it("control: a poll with an open socket reports online", async () => {
    const statuses: string[] = [];
    stubPage();
    const live = connectLive({
      wsPath: "/ws",
      pollPath: "/state",
      version: 1,
      onSnapshot: () => {},
      onStatus: (state) => statuses.push(state),
    });
    FakeSocket.all[0]?.open();
    await live.refresh();
    expect(statuses.at(-1)).toBe("online");
    live.close();
  });
});

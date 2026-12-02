/**
 * Fix round 9: a narrowed undo counts once a late stored answer makes its target a known own
 * entry (M1 of the cold review of round 8, probes P1a and P1b), an idle tab drops its failed try
 * when another tab sent the queue (L1), helper commands and the live socket time out (L2), and
 * the queued count after `stateInvalid` uses the words of the notice (N1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLive } from "../public/js/live.js";
import { COMMAND_TIMEOUT_MS, heartbeat, requestJson } from "../public/js/net.js";
import {
  addEntry,
  applyAnswer,
  canUndo,
  discardEntry,
  lastTryAfterChange,
  MAX_SERVER_TRIES,
  queueOutcome,
  type QueueState,
  queuedKey,
  requestBody,
  sentCommand,
  UNDONE_KEY,
} from "../public/js/policy.js";
import { de } from "../src/i18n/de";
import { en } from "../src/i18n/en";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

const entry = (clientId: string, type: string, matchId = "m1") => ({
  clientId,
  command: { type, matchId },
  after: [] as string[],
});

describe("a late stored answer for the entry a narrowed undo targets (M1)", () => {
  it("P1a: Undo stays off when the only own entry is the one the narrowed undo takes back", () => {
    // Tab A: G1 stuck after server errors, the undo for it behind. Tab B still has a request
    // for G1 in flight.
    const g1 = { ...entry("g1", "goal"), stuck: true };
    const u1 = entry("u1", "undo");
    const s0: QueueState = { queue: [g1, u1], entries: { m1: [3] }, discarded: {}, notSent: [] };
    const s1 = discardEntry(s0, g1).state;
    expect(s1.queue.map((e) => e.target)).toEqual(["g1"]);
    // Tab B's late 200 for G1: the room stored it at version 7.
    const s2 = applyAnswer(s1, g1, g1.command, 200, { changed: true, version: 7 }).state;
    expect(s2.entries.m1).toEqual([7]);
    // u1 is no longer narrowed: it counts against G1 and leaves with G1's version.
    expect(s2.queue.map((e) => [e.clientId, e.target, e.after])).toEqual([
      ["u1", undefined, ["g1"]],
    ]);
    const [u] = s2.queue;
    if (!u) throw new Error("no undo");
    expect(sentCommand(u, s2.entries)).toEqual({ type: "undo", matchId: "m1", entryVersion: 7 });
    // The only own entry is G1, and u1 already takes it back: a further undo has nothing.
    expect(canUndo(s2.entries, s2.queue, "m1")).toBe(false);
    expect(addEntry(s2, "u2", { type: "undo", matchId: "m1" })).toBeNull();
  });

  it("keeps the target when the answer records no version", () => {
    const g1 = { ...entry("g1", "goal"), stuck: true };
    const u1 = entry("u1", "undo");
    const s0: QueueState = { queue: [g1, u1], entries: { m1: [3] }, discarded: {}, notSent: [] };
    const s1 = discardEntry(s0, g1).state;
    // An answer without a new version (the version was taken back meanwhile, or no change).
    const forgotten = [...(s1.entries[UNDONE_KEY] ?? []), 7];
    const undone = { ...s1, entries: { ...s1.entries, [UNDONE_KEY]: forgotten } };
    const s2 = applyAnswer(undone, g1, g1.command, 200, { changed: true, version: 7 }).state;
    expect(s2.queue.map((e) => e.target)).toEqual(["g1"]);
    const s3 = applyAnswer(s1, g1, g1.command, 200, { changed: false }).state;
    expect(s3.queue.map((e) => e.target)).toEqual(["g1"]);
    // A late answer for another entry does not touch it.
    const other = entry("x", "goal");
    const s4 = applyAnswer(s1, other, other.command, 200, { changed: true, version: 8 }).state;
    expect(s4.queue.map((e) => e.target)).toEqual(["g1"]);
  });

  it("P1 control: without the late answer, Undo is off after the discard", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix9-p1-control");
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    phone.discardFirst();
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("P1b: after the late answer Undo is off, and the narrowed undo takes back G1", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix9-p1b");
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    const g1 = phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    const g1Body = requestBody(g1, sentCommand(g1, phone.entries));
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    expect(phone.queue[0]?.stuck).toBe(true);
    // Tab B's request for G1 reaches the room; its answer arrives after tab A's discard.
    const late = await call(`/api/v1/helper/${token}/commands`, { body: g1Body });
    expect(late.status).toBe(200);
    const lateBody = await json<{ changed?: boolean; version?: number }>(late.clone());
    phone.discardFirst();
    phone.lateAnswer(g1, g1.command, 200, lateBody);
    // The button the review found on is off: the narrowed undo already takes back G1.
    expect(phone.mayUndo(matchId)).toBe(false);
    expect(() => phone.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
    // The undo leaves with G1's version and the room takes back G1.
    expect(sentCommand(phone.next(), phone.entries)).toMatchObject({
      entryVersion: lateBody.version,
    });
    const res = await phone.sendFirst();
    const body = res ? await json<{ data?: { undid?: number } }>(res.clone()) : {};
    expect({ status: res?.status, undid: body.data?.undid }).toEqual({
      status: 200,
      undid: lateBody.version,
    });
    expect(phone.queue).toEqual([]);
    expect(phone.mayUndo(matchId)).toBe(false);
  });

  it("single tab: narrowed undo, new goal G5 and an undo for G5 all work", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "fix9-single-tab");
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    for (let i = 0; i < MAX_SERVER_TRIES; i += 1) phone.answer(500);
    phone.discardFirst();
    expect(phone.queue.map((e) => e.target)).toEqual([phone.queue[0]?.after[0]]);
    expect(phone.mayUndo(matchId)).toBe(false);
    phone.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    expect(phone.mayUndo(matchId)).toBe(true);
    phone.enqueue({ type: "undo", matchId });
    expect(phone.mayUndo(matchId)).toBe(false);
    // The room never got G1: it refuses the narrowed undo, which stays without effect.
    const first = await phone.sendFirst();
    expect(first?.status).toBe(409);
    // G5 is stored, the undo for G5 names its version and the room takes it back.
    expect((await phone.sendFirst())?.status).toBe(200);
    const g5Version = phone.lastSent(matchId);
    expect(g5Version).toBeTypeOf("number");
    const res = await phone.sendFirst();
    const body = res ? await json<{ data?: { undid?: number } }>(res.clone()) : {};
    expect({ status: res?.status, undid: body.data?.undid }).toEqual({
      status: 200,
      undid: g5Version,
    });
    expect(phone.queue).toEqual([]);
    expect(phone.dropped).toEqual([]);
  });
});

describe("an idle tab drops its failed try when another tab sent the queue (L1)", () => {
  it("keeps the failed try while an entry waits and drops it when none does", () => {
    const failed = { status: 0 };
    const g = entry("g", "goal");
    expect(lastTryAfterChange([g], failed)).toBe(failed);
    expect(lastTryAfterChange([], failed)).toBeUndefined();
    // Only entries the queue gave up on: nothing waits that the queue sends on its own.
    expect(lastTryAfterChange([{ ...g, stuck: true }], failed)).toBeUndefined();
    expect(lastTryAfterChange([], undefined)).toBeUndefined();
  });
});

describe("helper commands and the live socket time out (L2)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A fetch that never answers until its signal aborts, as on a network without uplink. */
  const hangingFetch = (async (_path: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;

  it("answers status 0 with the code timeout after the deadline, which the queue retries", async () => {
    const pending = requestJson("/x", { a: 1 }, undefined, { timeoutMs: 20, fetch: hangingFetch });
    await vi.advanceTimersByTimeAsync(20);
    const res = await pending;
    expect(res).toEqual({ status: 0, body: { ok: false, code: "timeout", message: "timeout" } });
    expect(queueOutcome(0, "timeout")).toBe("retry");
    expect(COMMAND_TIMEOUT_MS).toBe(15_000);
  });

  it("counts a body that does not arrive in time as a timeout, not as an empty answer", async () => {
    const slowBody = (async (_path: string, init?: RequestInit) => ({
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    })) as unknown as typeof fetch;
    const pending = requestJson("/x", undefined, undefined, { timeoutMs: 20, fetch: slowBody });
    await vi.advanceTimersByTimeAsync(20);
    const res = await pending;
    expect(res).toEqual({ status: 0, body: { ok: false, code: "timeout", message: "timeout" } });
  });

  it("without a deadline waits for the answer and keeps the network and parse rules", async () => {
    let signal: AbortSignal | null | undefined = null;
    const ok = (async (_path: string, init?: RequestInit) => {
      signal = init?.signal;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    }) as unknown as typeof fetch;
    const pending = requestJson("/x", undefined, undefined, { fetch: ok });
    await vi.advanceTimersByTimeAsync(40);
    expect(await pending).toEqual({ status: 201, body: { ok: true } });
    expect(signal).toBeUndefined();
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await requestJson("/x", {}, undefined, { timeoutMs: 1000, fetch: down })).toEqual({
      status: 0,
      body: { ok: false, code: "network", message: "network" },
    });
    const text = (async () => new Response("not json", { status: 502 })) as unknown as typeof fetch;
    expect(await requestJson("/x", {}, undefined, { timeoutMs: 1000, fetch: text })).toEqual({
      status: 502,
      body: null,
    });
  });

  it("heartbeat: runs onTimeout once without an answer, not while answers come", async () => {
    let timeouts = 0;
    let pings = 0;
    const silent = heartbeat({
      send: () => (pings += 1),
      onTimeout: () => (timeouts += 1),
      pingMs: 10,
      pongMs: 25,
    });
    await vi.advanceTimersByTimeAsync(120);
    expect(timeouts).toBe(1);
    // It stopped: no pings after the timeout.
    const after = pings;
    await vi.advanceTimersByTimeAsync(40);
    expect(pings).toBe(after);
    silent.stop();

    let late = 0;
    const answered = heartbeat({
      send: () => queueMicrotask(() => answered.alive()),
      onTimeout: () => (late += 1),
      pingMs: 10,
      pongMs: 25,
    });
    await vi.advanceTimersByTimeAsync(120);
    answered.stop();
    expect(late).toBe(0);
  });

  describe("connectLive", () => {
    /** A WebSocket that opens on demand and, on a network without uplink, never closes. */
    class FakeSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      static all: FakeSocket[] = [];
      static answerPings = false;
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
        if (FakeSocket.answerPings && data === "ping") {
          queueMicrotask(() => this.emit("message", { data: "pong" }));
        }
      }
      close() {
        // The closing handshake never ends without uplink: no close event.
        this.readyState = FakeSocket.CLOSING;
      }
      open() {
        this.readyState = FakeSocket.OPEN;
        this.emit("open");
      }
    }

    const statuses: string[] = [];
    function start() {
      FakeSocket.all = [];
      statuses.length = 0;
      vi.stubGlobal("WebSocket", FakeSocket);
      vi.stubGlobal("document", {
        visibilityState: "visible",
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
      vi.stubGlobal("location", { href: "https://turnierwand.example/h/x", protocol: "https:" });
      vi.stubGlobal("fetch", async () => new Response(null, { status: 304 }));
      return connectLive({
        wsPath: "/ws",
        pollPath: "/state",
        version: 1,
        onSnapshot: () => {},
        onStatus: (state) => statuses.push(state),
        pingMs: 10,
        pongMs: 25,
      });
    }

    afterEach(() => {
      FakeSocket.answerPings = false;
      vi.unstubAllGlobals();
    });

    it("marks an open socket without pong as reconnecting", async () => {
      const live = start();
      const socket = FakeSocket.all[0];
      if (!socket) throw new Error("no socket");
      socket.open();
      expect(live.connected).toBe(true);
      await vi.advanceTimersByTimeAsync(120);
      expect(socket.sent).toContain("ping");
      expect(statuses.at(-1)).toBe("connecting");
      expect(live.connected).toBe(false);
      expect(socket.readyState).toBe(FakeSocket.CLOSING);
      live.close();
    });

    it("stays online while the room answers the pings", async () => {
      FakeSocket.answerPings = true;
      const live = start();
      const socket = FakeSocket.all[0];
      if (!socket) throw new Error("no socket");
      socket.open();
      await vi.advanceTimersByTimeAsync(120);
      expect(socket.sent.length).toBeGreaterThan(2);
      expect(statuses).toEqual(["connecting", "online"]);
      expect(live.connected).toBe(true);
      live.close();
    });
  });
});

describe("queued wording after stateInvalid matches the notice (N1)", () => {
  it("says the entries wait for the organisers, not that they are sent again", () => {
    expect(queuedKey(1, 409, "stateInvalid")).toBe("queuedRepairOne");
    expect(queuedKey(3, 503, "stateInvalid")).toBe("queuedRepair");
    expect(queuedKey(1, 500, "serverError")).toBe("resendingOne");
    expect(queuedKey(2, 0, "network")).toBe("queued");
  });

  it("has its own text in both catalogs, in the words of the notice", () => {
    expect(de.ui.helper.queuedRepair).toContain("{n}");
    expect(de.ui.helper.queuedRepairOne).toContain("Turnierleitung");
    expect(de.ui.helper.waitingRepair).toContain("Turnierleitung");
    expect(de.ui.helper.queuedRepairOne).not.toContain("erneut gesendet");
    expect(en.ui.helper.queuedRepair).toContain("{n}");
    expect(en.ui.helper.queuedRepairOne).toContain("organisers");
    expect(en.ui.helper.waitingRepair).toContain("organisers");
    expect(en.ui.helper.queuedRepairOne).not.toContain("sent again");
  });
});

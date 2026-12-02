import { describe, expect, it } from "vitest";
import { newestOwnEntry, rememberCommand, takeBack } from "../public/js/own-entries.js";
import { canUndo, discardEntry } from "../public/js/policy.js";
import { prepareSend, takeAnswer } from "../public/js/send-step.js";
import { shownResult } from "../public/js/shown-result.js";

/**
 * The undo toast and the "Letzten Eintrag zurücknehmen" link take back one named entry: an entry
 * that never left the phone leaves the queue, any other entry gets an undo command.
 */

const M = "A-r1-1";
const goal = (side: "home" | "away" = "home", delta: 1 | -1 = 1) => ({
  type: "goal",
  matchId: M,
  side,
  delta,
});
type Entry = {
  clientId: string;
  command: Record<string, unknown> & { type: string; matchId?: string };
  after?: string[];
  target?: string;
  attempted?: boolean;
  stuck?: boolean;
  undoes?: { type: string };
};
const state = (queue: Entry[] = [], entries: Record<string, number[]> = {}) => ({
  queue,
  entries,
  discarded: {},
  notSent: [],
});
const queued = (
  clientId: string,
  command: Entry["command"] = goal(),
  extra: Partial<Entry> = {},
) => ({
  clientId,
  command,
  after: [],
  ...extra,
});
const match = { id: M, score: { home: 1, away: 0 }, penalties: null };

describe("the newest own entry", () => {
  it("is the newest queued entry, else the newest stored one", () => {
    const known = { 7: { clientId: "c-7", command: goal("away") } };
    expect(newestOwnEntry(state([], { [M]: [5, 7] }), M, known)).toMatchObject({
      clientId: "c-7",
      version: 7,
      command: goal("away"),
    });
    expect(newestOwnEntry(state([queued("c-9")], { [M]: [7] }), M, known)).toMatchObject({
      clientId: "c-9",
      version: null,
    });
  });

  it("skips what queued undos take back, by the same count as the Undo gate", () => {
    const undo = { type: "undo", matchId: M };
    const cases: [Entry[], number[]][] = [
      [[queued("c-1"), queued("u-1", undo)], [3]],
      [[queued("u-1", undo)], [3]],
      [[queued("u-1", undo)], []],
      [[queued("u-1", undo), queued("c-2")], [3]],
      [[queued("u-1", { ...undo, entryVersion: 3 })], [2, 3]],
      [[queued("u-1", undo, { target: "c-0" })], []],
    ];
    for (const [queue, stored] of cases) {
      const s = state(queue, { [M]: stored });
      expect(newestOwnEntry(s, M, {}) !== null).toBe(canUndo(s.entries, s.queue, M));
    }
    expect(
      newestOwnEntry(state([queued("c-1"), queued("u-1", undo)], { [M]: [3] }), M, {}),
    ).toMatchObject({ version: 3 });
  });
});

describe("taking back a named entry", () => {
  it("removes an entry that never left the phone from the queue", () => {
    const s = state([queued("c-1"), queued("c-2")]);
    const target = { clientId: "c-2", version: null, command: goal() };
    const result = takeBack(s, { matchId: M, target, known: {}, clientId: "u-1" });
    expect(result.outcome).toBe("removed");
    expect(result.state.queue.map((e) => e.clientId)).toEqual(["c-1"]);
  });

  it("queues an undo for an entry whose request started", () => {
    const s = state([queued("c-1", goal(), { attempted: true })]);
    const target = { clientId: "c-1", version: null, command: goal() };
    const result = takeBack(s, { matchId: M, target, known: {}, clientId: "u-1" });
    expect(result.outcome).toBe("queued");
    expect(result.state.queue.map((e) => [e.clientId, e.command])).toEqual([
      ["c-1", goal()],
      ["u-1", { type: "undo", matchId: M }],
    ]);
  });

  it("names the version of a stored entry, so no later entry is taken back instead", () => {
    const known = rememberCommand({}, { version: 7, clientId: "c-1", command: goal() });
    const target = { clientId: "c-1", version: null, command: goal() };
    const result = takeBack(state([], { [M]: [7] }), {
      matchId: M,
      target,
      known,
      clientId: "u-1",
    });
    expect(result.outcome).toBe("queued");
    expect(result.state.queue).toEqual([
      {
        clientId: "u-1",
        command: { type: "undo", matchId: M, entryVersion: 7 },
        after: [],
        undoes: goal(),
      },
    ]);
  });

  it("changes nothing when another entry came after the named one", () => {
    const s = state([queued("c-1"), queued("c-2")]);
    const target = { clientId: "c-1", version: null, command: goal() };
    const result = takeBack(s, { matchId: M, target, known: {}, clientId: "u-1" });
    expect(result).toEqual({ state: s, outcome: "notNewest" });
  });

  it("keeps Undo off after a discarded stuck undo, until a new own entry", () => {
    const known = rememberCommand({}, { version: 7, clientId: "c-1", command: goal() });
    const stuck = queued("u-1", { type: "undo", matchId: M }, { stuck: true, attempted: true });
    const after = discardEntry(state([stuck], { [M]: [7] }), stuck).state;
    expect(newestOwnEntry(after, M, known)).toBeNull();
    const target = { clientId: "c-1", version: 7, command: goal() };
    expect(takeBack(after, { matchId: M, target, known, clientId: "u-2" }).outcome).toBe(
      "notNewest",
    );
  });
});

describe("the shown result", () => {
  const shown = (
    queue: Parameters<typeof shownResult>[0]["queue"],
    storedClientIds: string[] = [],
  ) => shownResult({ match, queue, storedClientIds });

  it("adds queued goals and drops a goal that a queued undo takes back", () => {
    expect(shown([queued("c-1")]).score).toEqual({ home: 2, away: 0 });
    const undo = queued("u-1", { type: "undo", matchId: M });
    expect(shown([queued("c-1"), undo]).score).toEqual({ home: 1, away: 0 });
  });

  it("drops a stored goal that a queued undo names", () => {
    const undo = queued("u-1", { type: "undo", matchId: M, entryVersion: 7 }, { undoes: goal() });
    expect(shown([undo]).score).toEqual({ home: 0, away: 0 });
  });

  it("shows nothing for an undo narrowed to a discarded entry before its answer", () => {
    const undo = queued("u-1", { type: "undo", matchId: M }, { target: "c-0", undoes: goal() });
    expect(shown([undo]).score).toEqual({ home: 1, away: 0 });
  });

  it("shows queued penalties", () => {
    const pens = queued("p-1", {
      type: "setPenalties",
      matchId: M,
      penalties: { home: 4, away: 3 },
    });
    expect(shown([pens]).penalties).toEqual({ home: 4, away: 3 });
  });

  it("does not count a queued goal again that the snapshot holds", () => {
    expect(shown([queued("c-1")], ["c-1"]).score).toEqual({ home: 1, away: 0 });
  });

  it("does not take back a goal again when the snapshot holds the undo", () => {
    const undo = queued("u-1", { type: "undo", matchId: M, entryVersion: 7 }, { undoes: goal() });
    expect(shown([undo], ["u-1"]).score).toEqual({ home: 1, away: 0 });
  });

  it("takes back a goal the snapshot holds when its undo is not stored yet", () => {
    const undo = queued("u-1", { type: "undo", matchId: M }, { undoes: goal() });
    expect(shown([queued("c-1"), undo], ["c-1"]).score).toEqual({ home: 0, away: 0 });
  });

  it("takes back the goal the undo names, not an older queued one", () => {
    const away = queued("c-0", { type: "goal", matchId: M, side: "away", delta: 1 });
    const undo = queued("u-1", { type: "undo", matchId: M }, { undoes: goal() });
    expect(shown([away, queued("c-1"), undo], ["c-1"]).score).toEqual({ home: 0, away: 1 });
  });
});

describe("one request of the queue", () => {
  it("marks the entry as sent before the request starts", () => {
    const request = prepareSend(state([queued("c-1")]));
    expect(request?.queue.map((e) => e.attempted)).toEqual([true]);
    expect(request?.body).toEqual({ ...goal(), clientId: "c-1" });
  });

  it("keeps the client id and command of a stored entry by its version", () => {
    const entry = queued("c-1");
    const { result, known } = takeAnswer({
      state: state([entry]),
      known: {},
      entry,
      command: entry.command,
      status: 200,
      body: { changed: true, version: 12 },
    });
    expect(result.state.entries[M]).toEqual([12]);
    expect(known).toEqual({ 12: { clientId: "c-1", command: goal() } });
  });

  it("keeps an entry for the next try when the request got no answer", () => {
    const request = prepareSend(state([queued("c-1")]));
    if (!request) throw new Error("a request expected");
    const { result } = takeAnswer({
      state: state(request.queue),
      known: {},
      entry: request.entry,
      command: request.command,
      status: 0,
      body: null,
    });
    expect(result.outcome).toBe("retry");
    expect(result.state.queue).toEqual([{ ...queued("c-1"), attempted: true }]);
  });
});

describe("a refused shoot-out", () => {
  const pens = queued("p-1", {
    type: "setPenalties",
    matchId: M,
    penalties: { home: 4, away: 3 },
    expectedVersion: 9,
  });
  const finish = queued("f-1", { type: "finishMatch", matchId: M });
  const other = queued("g-2", { type: "goal", matchId: "B-r1-1", side: "home", delta: 1 });
  const answer = (status: number, body: object) =>
    takeAnswer({
      state: state([{ ...pens, attempted: true }, finish, other]),
      known: {},
      entry: pens,
      command: pens.command,
      status,
      body,
    });

  it("takes the Abpfiff confirmed with it out of the queue", () => {
    const { result, finishDropped } = answer(409, { code: "versionConflict" });
    expect(finishDropped).toBe(true);
    expect(result.state.queue).toEqual([other]);
  });

  it("leaves the Abpfiff in the queue when the shoot-out is stored", () => {
    const { result, finishDropped } = answer(200, { changed: true, version: 10 });
    expect(finishDropped).toBe(false);
    expect(result.state.queue).toEqual([finish, other]);
  });
});

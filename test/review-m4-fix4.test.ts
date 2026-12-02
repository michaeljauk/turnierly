/**
 * Cold review of the fourth m4 fix round (uncommitted on top of c45102d): a helper undo must name
 * an entry of its own phone. Each test states an invariant; a failing test shows where the round
 * breaks it.
 *
 * helper.js cannot load in a test. `HelperPhone` keeps its queue and undo bookkeeping with the
 * real policy.js functions, as helper.js does. Two tabs on one phone share localStorage, so they
 * share one queue and one `entries` record; the two-tab test models that with plain variables.
 */
import { describe, expect, it } from "vitest";
import { canUndo, outgoing, queueEntry, recordAnswer, requestBody } from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, command, helperTokenOf, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

interface Answer {
  code?: string;
  version: number;
  changed?: boolean;
  data?: { duplicate?: boolean; version?: number; undid?: number; linkId?: string } | null;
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

async function secondLink(cookie: string, slug: string, version: number): Promise<string> {
  const res = await command(cookie, slug, {
    type: "rotateHelperLink",
    expectedVersion: version,
    label: "Feld 2",
  });
  const body = await json<Answer>(res);
  if (res.status !== 200 || !body.data?.linkId) throw new Error(JSON.stringify(body));
  return helperTokenOf(cookie, slug, String(body.data.linkId));
}

describe("review m4-fix4: own newest entry stays undoable (invariant 2)", () => {
  it("after a stored undo the phone discarded, its own earlier goal is undoable or the button is off", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-discarded-undo";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 2, away: 0 });
    // The undo of the second goal is stored, the answer is lost, the queue gives up after
    // server errors and the helper discards it.
    phone.enqueue({ type: "undo", matchId });
    await phone.sendFirst(true);
    phone.discardFirst();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
    // The newest live entry of the match is the phone's own first goal.
    const enabled = canUndo(phone.entries, phone.queue, matchId);
    // Either the button is off (the page then does not queue an undo), or the undo takes back
    // the phone's own first goal.
    if (!enabled) {
      expect(() => phone.enqueue({ type: "undo", matchId })).toThrow(/does not queue/);
      return;
    }
    phone.enqueue({ type: "undo", matchId });
    const res = await outcome(await phone.sendFirst());
    expect({ enabled, res }).toEqual({ enabled, res: { status: 200, code: undefined } });
  });

  it("two tabs: a late duplicate answer does not bring back an entry the room already undid", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-two-tabs";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const path = `/api/v1/helper/${token}/commands`;
    // Shared localStorage of both tabs.
    let entries: Record<string, number[]> = {};
    let queue: { clientId: string; command: Record<string, unknown>; after: string[] }[] = [];
    const send = async (entry: (typeof queue)[number]) => {
      const cmd = outgoing(entry.command as { type: string; matchId: string }, entries);
      const res = await call(path, { body: requestBody(entry, cmd) });
      return { cmd, res, body: await json<Answer>(res.clone()) };
    };
    const at = (i: number) => {
      const entry = queue[i];
      if (!entry) throw new Error(`no queue entry ${i}`);
      return entry;
    };
    const enqueue = (clientId: string, cmd: Record<string, unknown>) => {
      queue = [...queue, queueEntry(queue, clientId, cmd as { matchId: string })];
    };
    enqueue("tabs-start-0001", { type: "startMatch", matchId });
    const s = await send(at(0));
    queue = queue.slice(1);
    entries = recordAnswer(entries, s.cmd, s.body);

    enqueue("tabs-goal-0001", { type: "goal", matchId, side: "home", delta: 1 });
    enqueue("tabs-undo-0001", { type: "undo", matchId });
    const goal = at(0);
    const undo = at(1);
    // Both tabs flush and send the goal. Tab 2 gets its answer first, records it and sends the
    // undo; tab 1's answer (a duplicate) arrives after that.
    const tab2Goal = await send(goal);
    queue = queue.filter((e) => e.clientId !== goal.clientId);
    entries = recordAnswer(entries, tab2Goal.cmd, tab2Goal.body);
    const tab1Goal = await send(goal);
    const tab2Undo = await send(undo);
    expect(tab2Undo.res.status).toBe(200);
    queue = queue.filter((e) => e.clientId !== undo.clientId);
    entries = recordAnswer(entries, tab2Undo.cmd, tab2Undo.body);
    entries = recordAnswer(entries, tab1Goal.cmd, tab1Goal.body);
    // Tab 1 finds the undo gone from the queue and stops.
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    // The goal is undone: it must not be the phone's newest entry again.
    expect(entries[matchId]).toEqual([s.body.version]);
  });
});

describe("review m4-fix4: no undo of another phone's entry (invariants 1 and 5)", () => {
  // Documented limit (docs/api.md, "Helpers"): one helper link is one trust domain. The room
  // cannot tell phones on one link apart, and a crafted client on the link can change the same
  // result with `goal` or `setScore` anyway. The per-phone rule keeps honest phones apart.
  it("a crafted client on the same link that names another phone's version is not refused", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-same-link-version";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const a = new HelperPhone(token, "phone-a");
    a.enqueue({ type: "startMatch", matchId });
    await a.sendFirst();
    a.enqueue({ type: "goal", matchId, side: "away", delta: 1 });
    await a.sendFirst();
    // Phone B sees the version in every public snapshot (the doc version after A's goal). It
    // names it.
    const goalVersion = a.lastSent(matchId);
    const res = await helperCommand(token, { type: "undo", matchId, entryVersion: goalVersion });
    expect(res.status).toBe(200);
    expect((await json<Answer>(res)).data?.undid).toBe(goalVersion);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 0 });
    // The same client reaches the same result without an undo: a correction needs only the
    // public version.
    const state = await json<AdminSnapshot>(
      await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
    );
    const fix = await helperCommand(token, {
      type: "setScore",
      matchId,
      score: { home: 0, away: 3 },
      expectedVersion: state.version,
    });
    expect(fix.status).toBe(200);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 0, away: 3 });
  });

  it("another link naming the entry's client id or version in `after` is refused", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-other-link";
    const { version, token } = await setUpCup(cookie, slug);
    const other = await secondLink(cookie, slug, version);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId, clientId: "link1-start-01" });
    const goal = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId,
        side: "home",
        delta: 1,
        clientId: "link1-goal-001",
      }),
    );
    const byId = await helperCommand(other, { type: "undo", matchId, after: ["link1-goal-001"] });
    expect(await outcome(byId)).toEqual({ status: 409, code: "notYourEntry" });
    const both = await helperCommand(other, {
      type: "undo",
      matchId,
      entryVersion: goal.version,
      after: ["link1-goal-001"],
    });
    expect(await outcome(both)).toEqual({ status: 409, code: "notYourEntry" });
    expect(await score(cookie, slug, "A-r1-1")).toEqual({ home: 1, away: 0 });
  });

  it("a helper naming the organiser's client id or an id of another match is refused", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-organiser-id";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId, clientId: "own-start-0001" });
    await helperCommand(token, {
      type: "startMatch",
      matchId: "B-r1-1",
      clientId: "own-other-match",
    });
    const org = await command(cookie, slug, {
      type: "goal",
      matchId,
      side: "home",
      delta: 1,
      clientId: "organiser-goal-1",
    });
    expect(org.status).toBe(200);
    const res = await helperCommand(token, {
      type: "undo",
      matchId,
      after: ["organiser-goal-1", "own-other-match", "own-start-0001"],
    });
    expect(await outcome(res)).toEqual({ status: 409, code: "notYourEntry" });
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });

  it("a resend whose client id another link stored answers that link's version, nothing runs", async () => {
    const { cookie } = await signInAs();
    const slug = "rv4-foreign-dup";
    const { version, token } = await setUpCup(cookie, slug);
    const other = await secondLink(cookie, slug, version);
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    await helperCommand(token, {
      type: "goal",
      matchId,
      side: "home",
      delta: 1,
      clientId: "link1-goal-002",
    });
    const res = await helperCommand(other, {
      type: "undo",
      matchId,
      clientId: "link1-goal-002",
    });
    const body = await json<Answer>(res);
    // Nothing is undone; the duplicate answer carries no `undid` for a goal.
    expect(body.data?.undid).toBeUndefined();
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });
});

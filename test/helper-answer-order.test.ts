import { describe, expect, it } from "vitest";
import { setUpCup, signInAs } from "./helpers/api";
import { helperCommand, levelKnockout, playGroups } from "./helpers/cup";
import { emptyStorage, HelperPage, ResultNetwork, settle } from "./helpers/fake-room";

/**
 * The live update of a stored entry can reach the helper page before the answer to the entry.
 * The page then counts the entry once: the snapshot holds it already.
 */

const M = "A-r1-1";
let n = 0;

async function setUp() {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, `answer-order-${++n}`);
  await helperCommand(token, { type: "startMatch", matchId: M });
  const net = new ResultNetwork(token);
  const page = new HelperPage(net, emptyStorage(), await net.roomState());
  const room = async () => (await net.roomState()).matches.find((x) => x.id === M)?.score;
  return { net, page, room };
}

/** The next live update reaches the page. */
function deliverFrame(net: ResultNetwork, page: HelperPage) {
  const frame = net.frames.shift();
  if (!frame) throw new Error("no live update on its way");
  page.receiveSnapshot(frame);
}

describe("a live update before the answer", () => {
  it("shows a stored goal once", async () => {
    const t = await setUp();
    t.page.actions.goal({ matchId: M, side: "home", delta: 1 });
    t.page.send();
    await t.net.process();
    deliverFrame(t.net, t.page);
    await settle();
    expect(await t.room()).toEqual({ home: 1, away: 0 });
    expect(t.page.shown(M).score).toEqual({ home: 1, away: 0 });
  });

  it("takes back a stored goal once", async () => {
    const t = await setUp();
    t.page.actions.goal({ matchId: M, side: "home", delta: 1 });
    t.page.actions.goal({ matchId: M, side: "home", delta: 1 });
    for (const _goal of [1, 2]) {
      t.page.send();
      await t.net.process();
      t.net.answer();
      await settle();
    }
    const latest = t.net.frames.pop();
    if (!latest) throw new Error("no live update on its way");
    t.page.receiveSnapshot(latest);
    t.net.frames.length = 0;
    expect(t.page.shown(M).score).toEqual({ home: 2, away: 0 });
    const last = t.page.actions.lastEntry(M);
    if (!last) throw new Error("no own entry to take back");
    t.page.actions.undoEntry(M, last);
    t.page.send();
    await t.net.process();
    deliverFrame(t.net, t.page);
    expect(await t.room()).toEqual({ home: 1, away: 0 });
    expect(t.page.shown(M).score).toEqual({ home: 1, away: 0 });
  });
});

describe("shoot-out counters after a confirmed Abpfiff offline", () => {
  it("show nothing the queue does not send, and the result shows the queued shoot-out", async () => {
    const { cookie } = await signInAs();
    const slug = `answer-order-pens-${++n}`;
    const { token } = await setUpCup(cookie, slug);
    await playGroups(cookie, slug, token);
    await levelKnockout(token, "finals-sf1");
    const net = new ResultNetwork(token);
    const page = new HelperPage(net, emptyStorage(), await net.roomState());
    const id = "finals-sf1";
    page.online = false;
    const act = page.actions;
    const finish = () =>
      act.finish({ match: page.match(id), shown: page.shown(id), version: page.snap.version });
    const tap = (side: "home" | "away") =>
      act.countPenalty({
        matchId: id,
        counts: act.penaltyCounts(page.match(id), page.shown(id)) ?? { home: 0, away: 0 },
        side,
        delta: 1,
      });
    finish();
    tap("home");
    tap("home");
    finish();
    expect(page.storage.state.queue.map((e) => e.command.type)).toEqual([
      "setPenalties",
      "finishMatch",
    ]);
    tap("away");
    const shown = page.shown(id);
    expect(shown.penalties).toEqual({ home: 2, away: 0 });
    expect(act.penaltyCounts(page.match(id), shown)).toBeNull();
    finish();
    expect(page.storage.state.queue.map((e) => e.command.type)).toEqual([
      "setPenalties",
      "finishMatch",
    ]);
  });
});

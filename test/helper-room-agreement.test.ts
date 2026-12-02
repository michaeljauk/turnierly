import { describe, expect, it } from "vitest";
import { emptyStorage, HelperPage, ResultNetwork, settle } from "./helpers/fake-room";
import { setUpCup, signInAs } from "./helpers/api";
import { helperCommand, levelKnockout, playGroups } from "./helpers/cup";

/**
 * Whatever the order of requests, answers, live updates and reloads, the helper page shows the
 * room's result as soon as nothing of its own waits: a goal, its undo from the toast or the
 * link, and a shoot-out with Abpfiff. The room is the real one; only the network is in the
 * test's hands.
 */

type Step =
  | "goal"
  | "goalAway"
  | "toastUndo"
  | "linkUndo"
  | "send"
  | "process"
  | "answer"
  | "frame"
  | "other"
  | "offline"
  | "online"
  | "reload"
  | "finish"
  | "penaltyHome"
  | "penaltyAway";

const GROUP_MATCH = "A-r1-1";
let tournaments = 0;
/** A fresh tournament address per case. */
const slug = (name: string) => `agree-${name}-${++tournaments}`;
const SEMIFINAL = "finals-sf1";

async function setUp(name: string, { knockout = false } = {}) {
  const { cookie } = await signInAs();
  const address = slug(name);
  const { token } = await setUpCup(cookie, address);
  const matchId = knockout ? SEMIFINAL : GROUP_MATCH;
  if (knockout) {
    await playGroups(cookie, address, token);
    await levelKnockout(token, matchId);
  } else {
    await helperCommand(token, { type: "startMatch", matchId });
  }
  const network = new ResultNetwork(token);
  let page = new HelperPage(network, emptyStorage(), await network.roomState());

  const roomShown = async () => {
    const m = (await network.roomState()).matches.find((x) => x.id === matchId);
    return { score: m?.score, penalties: m?.penalties, status: m?.status };
  };
  const quiet = () =>
    network.idle && network.frames.length === 0 && page.storage.state.queue.length === 0;

  const apply = async (step: Step) => {
    const counts = () => page.actions.draft(matchId) ?? { home: 0, away: 0 };
    switch (step) {
      case "goal":
      case "goalAway":
        page.actions.goal({ matchId, side: step === "goal" ? "home" : "away", delta: 1 });
        break;
      case "toastUndo":
        page.toasts
          .filter((t) => t.action)
          .at(-1)
          ?.action?.run();
        break;
      case "linkUndo": {
        const last = page.actions.lastEntry(matchId);
        if (!last) throw new Error("no own entry to take back");
        page.actions.undoEntry(matchId, last);
        break;
      }
      case "send":
        page.send();
        break;
      case "process":
        await network.process();
        break;
      case "answer":
        network.answer();
        break;
      case "frame": {
        const frame = network.frames.shift();
        if (frame) page.receiveSnapshot(frame);
        break;
      }
      case "other":
        await network.other({ type: "goal", matchId, side: "away", delta: 1 });
        break;
      case "offline":
        page.online = false;
        break;
      case "online":
        page.online = true;
        break;
      case "reload":
        page = await page.reload();
        break;
      case "finish":
        page.actions.finish({
          match: page.match(matchId),
          shown: page.shown(matchId),
          version: page.snap.version,
        });
        break;
      case "penaltyHome":
      case "penaltyAway":
        page.actions.countPenalty({
          matchId,
          counts: counts(),
          side: step === "penaltyHome" ? "home" : "away",
          delta: 1,
        });
        break;
    }
    await settle();
  };

  /**
   * Runs the steps. After each one the page never goes back to an older version, and once
   * nothing of its own waits and every answer and live update arrived, it shows the room's
   * result.
   */
  const run = async (steps: Step[]) => {
    let highest = page.snap.version;
    for (const step of steps) {
      await apply(step);
      expect(page.snap.version, `version of the page after ${step}`).toBeGreaterThanOrEqual(
        highest,
      );
      highest = page.snap.version;
      if (quiet()) expect(page.shown(matchId), `result after ${step}`).toEqual(await roomShown());
    }
  };

  /** Sends what still waits and delivers every answer and live update. */
  const drain = async () => {
    for (let round = 0; round < 20 && !quiet(); round += 1) {
      page.online = true;
      page.send();
      while (!network.idle) {
        await network.process().catch(() => {});
        network.answer();
        await settle();
      }
      while (network.frames.length > 0) await apply("frame");
    }
    expect(quiet(), "everything sent and delivered").toBe(true);
    expect(page.shown(matchId)).toEqual(await roomShown());
  };

  return { run, drain, roomShown, page: () => page, network };
}

describe("a goal and its undo from the toast", () => {
  it.each<[string, Step[], { home: number; away: number }]>([
    [
      "undo after the goal arrived",
      ["goal", "send", "process", "answer", "frame", "toastUndo", "send", "process", "answer"],
      { home: 0, away: 0 },
    ],
    [
      "undo while the goal is on its way",
      ["goal", "send", "toastUndo", "process", "answer", "send", "process", "frame", "answer"],
      { home: 0, away: 0 },
    ],
    [
      "live update before the answer",
      ["goal", "send", "process", "frame", "toastUndo", "answer", "send", "process", "answer"],
      { home: 0, away: 0 },
    ],
    [
      "offline: the goal never leaves the phone",
      ["offline", "goal", "send", "toastUndo", "online", "send"],
      { home: 0, away: 0 },
    ],
    [
      "offline: only the newest of two goals is taken back",
      ["offline", "goal", "goalAway", "toastUndo", "online", "send", "process", "answer"],
      { home: 1, away: 0 },
    ],
  ])("ends as the room has it: %s", async (_name, steps, score) => {
    const t = await setUp("toast");
    await t.run(steps);
    await t.drain();
    expect((await t.roomShown()).score).toEqual(score);
  });

  it("starts no request for a goal taken back offline", async () => {
    const t = await setUp("toast-offline-no-request");
    await t.run(["offline", "goal", "send", "toastUndo", "online", "send"]);
    expect(t.network.idle).toBe(true);
    expect(t.page().storage.state.queue).toEqual([]);
  });
});

describe("another helper enters a later goal while the toast shows", () => {
  it.each<[string, Step[]]>([
    ["before the undo leaves", ["goal", "send", "process", "answer", "other", "toastUndo"]],
    ["live updates late", ["goal", "send", "process", "other", "answer", "toastUndo", "frame"]],
  ])("the room refuses the undo and the page shows the room's score: %s", async (_n, steps) => {
    const t = await setUp("other");
    await t.run([...steps, "send", "process", "answer", "frame", "frame", "frame"]);
    await t.drain();
    expect((await t.roomShown()).score).toEqual({ home: 1, away: 1 });
    expect(t.page().actions.lastEntry(GROUP_MATCH)).toBeNull();
  });
});

describe("a reload while the toast shows", () => {
  it("loses the answer, sends the goal again once and the link still takes it back", async () => {
    const t = await setUp("reload-answer-lost");
    // The first answer reaches the page that is gone, the second one the reloaded page.
    await t.run([
      "goal",
      "send",
      "process",
      "reload",
      "send",
      "process",
      "answer",
      "answer",
      "frame",
    ]);
    expect((await t.roomShown()).score).toEqual({ home: 1, away: 0 });
    expect(t.page().actions.lastEntry(GROUP_MATCH)?.command).toMatchObject({ type: "goal" });
    await t.run(["linkUndo", "send", "process", "answer", "frame"]);
    await t.drain();
    expect((await t.roomShown()).score).toEqual({ home: 0, away: 0 });
  });

  it("keeps an offline goal and the link takes it back without a request", async () => {
    const t = await setUp("reload-offline");
    await t.run(["offline", "goal", "reload", "offline", "linkUndo", "online", "send"]);
    expect(t.network.idle).toBe(true);
    await t.drain();
    expect((await t.roomShown()).score).toEqual({ home: 0, away: 0 });
  });
});

describe("a shoot-out counted with +1 and sent with Abpfiff", () => {
  const COUNT: Step[] = ["finish", "penaltyHome", "penaltyHome", "penaltyAway", "finish"];

  it.each<[string, Step[]]>([
    ["in order", ["send", "process", "answer", "send", "process", "answer", "frame", "frame"]],
    ["live updates first", ["send", "process", "frame", "answer", "send", "process", "frame"]],
    ["reload in the middle", ["send", "process", "reload", "send", "process", "answer", "send"]],
  ])("ends final with the shoot-out: %s", async (_name, steps) => {
    const t = await setUp("pens", { knockout: true });
    await t.run([...COUNT, ...steps]);
    await t.drain();
    expect(await t.roomShown()).toEqual({
      score: { home: 1, away: 1 },
      penalties: { home: 2, away: 1 },
      status: "final",
    });
  });

  it("shows the room's result when another helper's goal makes the shoot-out stale", async () => {
    const t = await setUp("pens-stale", { knockout: true });
    await t.run([...COUNT, "other", "send", "process", "answer", "send", "process", "answer"]);
    await t.drain();
    expect(await t.roomShown()).toEqual({
      score: { home: 1, away: 2 },
      penalties: null,
      status: "final",
    });
  });
});

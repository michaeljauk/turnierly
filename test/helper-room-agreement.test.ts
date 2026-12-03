import { describe, expect, it } from "vitest";
import { emptyStorage, HelperPage, ResultNetwork, settle } from "./helpers/fake-room";
import { setUpCup, signInAs } from "./helpers/api";
import { helperCommand, levelKnockout, playGroups } from "./helpers/cup";

/**
 * Whatever the order of requests, answers, live updates and reloads, the helper page shows the
 * result of the snapshot it holds plus its own queued entries that the room did not store by
 * that snapshot: after every step. Once nothing of its own waits, that is the room's result. The
 * cases cover a goal, its undo from the toast or the link, and a shoot-out with Abpfiff. The
 * room is the real one; only the network is in the test's hands.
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

  /**
   * What the page must show: the result of its snapshot, plus each own queued entry that the
   * room did not store by the snapshot's version (the network records where the room stored
   * each request, answered or not).
   */
  const expectedShown = () => {
    const m = page.match(matchId);
    let score = { ...(m.score ?? { home: 0, away: 0 }) };
    let penalties = m.penalties;
    const inSnapshot = (clientId: string) =>
      (network.storedAt.get(clientId) ?? Number.POSITIVE_INFINITY) <= page.snap.version;
    type Goal = { side: "home" | "away"; delta: number };
    const addGoal = (goal: Goal, sign: 1 | -1) => {
      score = { ...score, [goal.side]: Math.max(0, score[goal.side] + sign * goal.delta) };
    };
    for (const entry of page.storage.state.queue) {
      const command = entry.command as typeof entry.command &
        Partial<Goal> & {
          penalties?: typeof penalties;
        };
      if (command.matchId !== matchId || entry.stuck || inSnapshot(entry.clientId)) continue;
      if (command.type === "goal") addGoal(command as Goal, 1);
      if (command.type === "undo" && entry.undoes?.type === "goal") {
        addGoal(entry.undoes as unknown as Goal, -1);
      }
      if (command.type === "setPenalties") penalties = command.penalties ?? null;
    }
    return { score, penalties, status: m.status };
  };

  const apply = async (step: Step) => {
    // The counts the shoot-out entry shows; the taps of a hidden entry change nothing.
    const counts = () =>
      page.actions.penaltyCounts(page.match(matchId), page.shown(matchId)) ?? {
        home: 0,
        away: 0,
      };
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
   * Runs the steps. After each one the page never goes back to an older version and shows its
   * snapshot plus the own entries the snapshot does not hold (`expectedShown`). Once nothing of
   * its own waits and every answer and live update arrived, it shows the room's result.
   */
  const run = async (steps: Step[]) => {
    let highest = page.snap.version;
    for (const [i, step] of steps.entries()) {
      await apply(step);
      const at = `after step ${i + 1} (${step})`;
      expect(page.snap.version, `version of the page ${at}`).toBeGreaterThanOrEqual(highest);
      highest = page.snap.version;
      expect(page.shown(matchId), `result ${at}`).toEqual(expectedShown());
      if (quiet()) expect(page.shown(matchId), `room's result ${at}`).toEqual(await roomShown());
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
      "live update before the answer, undo after it",
      ["goal", "send", "process", "frame", "answer", "toastUndo", "send", "process", "frame"],
      { home: 0, away: 0 },
    ],
    [
      "live update of the undo before its answer",
      ["goal", "send", "process", "answer", "frame", "toastUndo", "send", "process", "frame"],
      { home: 0, away: 0 },
    ],
    [
      "offline: a goal taken back before its first try",
      ["offline", "goal", "toastUndo", "online", "send"],
      { home: 0, away: 0 },
    ],
    [
      "offline: a goal whose try failed is taken back by an undo",
      ["offline", "goal", "send", "toastUndo", "online", "send", "process", "frame", "answer"],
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

  it("starts no request for a goal taken back before its first try", async () => {
    const t = await setUp("toast-offline-no-request");
    await t.run(["offline", "goal", "toastUndo", "online", "send"]);
    expect(t.network.idle).toBe(true);
    expect(t.page().storage.state.queue).toEqual([]);
  });

  it("tries to send while offline and keeps the goal for the next try", async () => {
    const t = await setUp("toast-offline-try");
    await t.run(["offline", "goal", "send"]);
    expect(t.page().storage.state.queue.map((e) => e.attempted)).toEqual([true]);
    await t.run(["online", "send", "process", "answer", "frame"]);
    expect((await t.roomShown()).score).toEqual({ home: 1, away: 0 });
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
    ["a tap after Abpfiff", ["penaltyAway", "finish", "send", "process", "frame", "answer"]],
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

  it("does not end the match when another helper's goal makes the shoot-out stale", async () => {
    const t = await setUp("pens-stale", { knockout: true });
    await t.run([...COUNT, "other", "send", "process", "answer", "frame", "frame"]);
    expect(t.page().storage.state.queue).toEqual([]);
    expect(t.page().toasts.at(-1)?.text).toBe("finishNotSent");
    await t.drain();
    expect(await t.roomShown()).toEqual({
      score: { home: 1, away: 2 },
      penalties: null,
      status: "live",
    });
  });
});

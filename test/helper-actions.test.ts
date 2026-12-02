import { describe, expect, it } from "vitest";
import { createHelperActions } from "../public/js/helper-actions.js";
import type { KnownCommands, State } from "../public/js/own-entries.js";

/** The buttons of the helper page: goal with undo toast, the take-back link and Abpfiff. */

const M = "finals-sf1";
type Toast = { text: string; action?: { label: string; run: () => void } };

function page({ answer = true }: { answer?: boolean } = {}) {
  let state: State = { queue: [], entries: {}, discarded: {}, notSent: [] };
  let drafts: Record<string, { home: number; away: number }> = {};
  const known: KnownCommands = {};
  const toasts: Toast[] = [];
  const questions: string[] = [];
  let n = 0;
  const actions = createHelperActions({
    load: () => state,
    save: (_before, after) => {
      state = after;
    },
    known: () => known,
    drafts: {
      load: () => drafts,
      save: (next) => {
        drafts = next;
      },
    },
    newClientId: () => `client-${++n}`,
    changed: () => {},
    toast: (toast) => toasts.push(toast),
    ask: (question) => {
      questions.push(question);
      return answer;
    },
    texts: {
      entered: (c) => `Tor für ${c.side === "home" ? "SC Bergland" : "FC Tal"} eingetragen.`,
      undone: (c) => `Zurückgenommen: ${c?.type ?? "?"}.`,
      undo: "Rückgängig",
      notNewest: "nicht der letzte",
      penaltiesLevel: "Beim Neunmeterschießen braucht es einen Sieger.",
      finishQuestion: (m, shown, p) =>
        `Abpfiff ${m.number}: ${shown.score.home}:${shown.score.away}${p ? `, ${p.home}:${p.away} n. N.` : ""}?`,
    },
  });
  return {
    actions,
    toasts,
    questions,
    queue: () => state.queue,
    setQueue: (queue: State["queue"]) => {
      state = { ...state, queue };
    },
  };
}

const knockout = { id: M, number: 13, groupId: null, status: "live" };
const level = { score: { home: 1, away: 1 }, penalties: null };

describe("a goal", () => {
  it("shows a toast that names it and takes back exactly this goal", () => {
    const p = page();
    p.actions.goal({ matchId: M, side: "home", delta: 1 });
    expect(p.toasts[0]?.text).toBe("Tor für SC Bergland eingetragen.");
    expect(p.toasts[0]?.action?.label).toBe("Rückgängig");
    p.actions.goal({ matchId: M, side: "away", delta: 1 });
    p.toasts[1]?.action?.run();
    expect(p.queue().map((e) => e.command)).toEqual([
      { type: "goal", matchId: M, side: "home", delta: 1 },
    ]);
    expect(p.toasts.at(-1)?.text).toBe("Zurückgenommen: goal.");
  });

  it("sends an undo when the goal already left the phone", () => {
    const p = page();
    p.actions.goal({ matchId: M, side: "home", delta: 1 });
    p.setQueue(p.queue().map((e) => ({ ...e, attempted: true })));
    p.toasts[0]?.action?.run();
    expect(p.queue().map((e) => e.command.type)).toEqual(["goal", "undo"]);
  });

  it("takes back nothing from an old toast after a newer goal", () => {
    const p = page();
    p.actions.goal({ matchId: M, side: "home", delta: 1 });
    p.actions.goal({ matchId: M, side: "away", delta: 1 });
    p.toasts[0]?.action?.run();
    expect(p.queue()).toHaveLength(2);
    expect(p.toasts.at(-1)?.text).toBe("nicht der letzte");
  });
});

describe("an Abpfiff that waits to be sent", () => {
  const ahead = { score: { home: 2, away: 1 }, penalties: null };
  const waiting = () => {
    const p = page();
    p.actions.goal({ matchId: M, side: "home", delta: 1 });
    p.actions.finish({ match: knockout, shown: ahead, version: 30 });
    return p;
  };

  it("takes no further goal", () => {
    const p = waiting();
    const queued = p.queue().length;
    p.actions.goal({ matchId: M, side: "away", delta: 1 });
    p.actions.goal({ matchId: M, side: "home", delta: -1 });
    expect(p.queue()).toHaveLength(queued);
  });

  it("lets only the Abpfiff itself be taken back", () => {
    const p = waiting();
    const goal = p.queue()[0];
    expect(goal?.command.type).toBe("goal");
    expect(goal && p.actions.canTakeBack(M, goal)).toBe(false);
    const queued = p.queue().length;
    p.toasts[0]?.action?.run();
    expect(p.queue()).toHaveLength(queued);
    const last = p.actions.lastEntry(M);
    expect(last?.command?.type).toBe("finishMatch");
    expect(last && p.actions.canTakeBack(M, last)).toBe(true);
  });
});

describe("the link under the score", () => {
  it("names and takes back the newest own entry", () => {
    const p = page();
    p.actions.enqueue({ type: "startMatch", matchId: M });
    const last = p.actions.lastEntry(M);
    expect(last?.command).toEqual({ type: "startMatch", matchId: M });
    if (last) p.actions.undoEntry(M, last);
    expect(p.queue()).toEqual([]);
    expect(p.actions.lastEntry(M)).toBeNull();
  });
});

describe("Abpfiff in a level knockout match", () => {
  it("opens the shoot-out entry, refuses a level shoot-out, then asks with the full result", () => {
    const p = page();
    const finish = () => p.actions.finish({ match: knockout, shown: level, version: 30 });
    expect(p.actions.penaltyCounts(knockout, level)).toBeNull();
    finish();
    expect(p.actions.penaltyCounts(knockout, level)).toEqual({ home: 0, away: 0 });
    expect(p.questions).toEqual([]);
    finish();
    expect(p.toasts.at(-1)?.text).toBe("Beim Neunmeterschießen braucht es einen Sieger.");
    p.actions.countPenalty({ matchId: M, counts: { home: 0, away: 0 }, side: "home", delta: 1 });
    finish();
    expect(p.questions).toEqual(["Abpfiff 13: 1:1, 1:0 n. N.?"]);
    expect(p.queue().map((e) => e.command)).toEqual([
      { type: "setPenalties", matchId: M, penalties: { home: 1, away: 0 }, expectedVersion: 30 },
      { type: "finishMatch", matchId: M },
    ]);
  });

  it("after the confirmed Abpfiff shows no counter and offers no second Abpfiff", () => {
    const p = page();
    const finish = () => p.actions.finish({ match: knockout, shown: level, version: 30 });
    p.actions.countPenalty({ matchId: M, counts: { home: 1, away: 0 }, side: "home", delta: 1 });
    finish();
    expect(p.actions.finishing(M)).toBe(true);
    expect(p.actions.penaltyCounts(knockout, level)).toBeNull();
    p.actions.countPenalty({ matchId: M, counts: { home: 2, away: 0 }, side: "away", delta: 1 });
    expect(p.actions.penaltyCounts(knockout, level)).toBeNull();
    finish();
    expect(p.questions).toHaveLength(1);
    expect(p.queue().map((e) => e.command.type)).toEqual(["setPenalties", "finishMatch"]);
  });

  it("offers Abpfiff again once the queued one is taken back", () => {
    const p = page();
    p.actions.finish({
      match: knockout,
      shown: { ...level, score: { home: 2, away: 1 } },
      version: 30,
    });
    expect(p.actions.finishing(M)).toBe(true);
    const last = p.actions.lastEntry(M);
    if (last) p.actions.undoEntry(M, last);
    expect(p.actions.finishing(M)).toBe(false);
  });

  it("keeps no counts of its own once Abpfiff sent them, also when both entries are taken back", () => {
    const p = page();
    p.actions.countPenalty({ matchId: M, counts: { home: 1, away: 0 }, side: "home", delta: 1 });
    p.actions.finish({ match: knockout, shown: level, version: 30 });
    for (const type of ["finishMatch", "setPenalties"]) {
      const last = p.actions.lastEntry(M);
      expect(last?.command?.type).toBe(type);
      if (last) p.actions.undoEntry(M, last);
    }
    expect(p.queue()).toEqual([]);
    expect(p.actions.penaltyCounts(knockout, level)).toBeNull();
  });

  it("sends nothing when the helper says no", () => {
    const p = page({ answer: false });
    p.actions.countPenalty({ matchId: M, counts: { home: 3, away: 2 }, side: "home", delta: 1 });
    p.actions.finish({ match: knockout, shown: level, version: 30 });
    expect(p.queue()).toEqual([]);
  });

  it("forgets the counts once the match no longer runs", () => {
    const p = page();
    p.actions.countPenalty({ matchId: M, counts: { home: 0, away: 0 }, side: "away", delta: 1 });
    p.actions.forgetEnded([M]);
    expect(p.actions.penaltyCounts(knockout, level)).toEqual({ home: 0, away: 1 });
    p.actions.forgetEnded([]);
    expect(p.actions.penaltyCounts(knockout, level)).toBeNull();
  });
});

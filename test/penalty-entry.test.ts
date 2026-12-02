import { describe, expect, it } from "vitest";
import {
  countPenalty,
  finishQueued,
  finishStep,
  penaltyEntry,
} from "../public/js/penalty-entry.js";
import { resultLine } from "../public/js/score.js";

/** The shoot-out on the helper page: only where the match needs a winner, by +1 per side. */

const knockout = { id: "finals-sf1", number: 13, groupId: null, status: "live" };
const group = { id: "A-r1-1", number: 1, groupId: "A", status: "live" };
const level = { score: { home: 2, away: 2 }, penalties: null };
const ahead = { score: { home: 2, away: 1 }, penalties: null };

const entry = (input: Omit<Parameters<typeof penaltyEntry>[0], "finishQueued">) =>
  penaltyEntry({ ...input, finishQueued: false });

describe("the shoot-out entry", () => {
  it("never shows in a group match", () => {
    expect(entry({ match: group, shown: level, draft: null, fullTime: true })).toBeNull();
    expect(
      entry({ match: group, shown: level, draft: { home: 1, away: 0 }, fullTime: true }),
    ).toBeNull();
  });

  it("shows in a level knockout match once full time came", () => {
    expect(entry({ match: knockout, shown: level, draft: null, fullTime: false })).toBeNull();
    expect(entry({ match: knockout, shown: level, draft: null, fullTime: true })).toEqual({
      home: 0,
      away: 0,
    });
    const draft = { home: 3, away: 2 };
    expect(entry({ match: knockout, shown: level, draft, fullTime: false })).toEqual(draft);
  });

  it("hides when the score is not level", () => {
    expect(entry({ match: knockout, shown: ahead, draft: null, fullTime: true })).toBeNull();
  });

  it("hides while an Abpfiff of the match waits in the queue", () => {
    const draft = { home: 3, away: 2 };
    const input = { match: knockout, shown: level, draft, fullTime: true };
    expect(penaltyEntry({ ...input, finishQueued: true })).toBeNull();
    expect(penaltyEntry({ ...input, finishQueued: false })).toEqual(draft);
  });

  it("knows an Abpfiff of the match in the queue, sent or not", () => {
    const sent = { command: { type: "finishMatch", matchId: knockout.id }, attempted: true };
    const other = { command: { type: "finishMatch", matchId: group.id } };
    expect(finishQueued([other, sent], knockout.id)).toBe(true);
    expect(finishQueued([other], knockout.id)).toBe(false);
  });

  it("counts with +1 and -1 per side, never below 0", () => {
    const one = countPenalty({ home: 0, away: 0 }, "home", 1);
    expect(one).toEqual({ home: 1, away: 0 });
    expect(countPenalty(one, "away", -1)).toEqual({ home: 1, away: 0 });
  });
});

describe("Abpfiff", () => {
  const step = (input: Partial<Parameters<typeof finishStep>[0]>) =>
    finishStep({
      match: knockout,
      shown: level,
      draft: null,
      fullTime: false,
      finishQueued: false,
      version: 40,
      ...input,
    });

  it("opens the shoot-out entry first in a level knockout match", () => {
    expect(step({})).toEqual({ kind: "openPenalties" });
  });

  it("refuses a level shoot-out", () => {
    expect(step({ fullTime: true })).toEqual({ kind: "refuse" });
    expect(step({ draft: { home: 4, away: 4 } })).toEqual({ kind: "refuse" });
  });

  it("sends the shoot-out and the end of the match in one go", () => {
    expect(step({ draft: { home: 4, away: 3 } })).toEqual({
      kind: "confirm",
      penalties: { home: 4, away: 3 },
      commands: [
        {
          type: "setPenalties",
          matchId: knockout.id,
          penalties: { home: 4, away: 3 },
          expectedVersion: 40,
        },
        { type: "finishMatch", matchId: knockout.id },
      ],
    });
  });

  it("sends only the end of the match when the room holds the same shoot-out", () => {
    const stored = { ...level, penalties: { home: 4, away: 3 } };
    expect(step({ shown: stored })).toEqual({
      kind: "confirm",
      penalties: { home: 4, away: 3 },
      commands: [{ type: "finishMatch", matchId: knockout.id }],
    });
  });

  it("does nothing while an Abpfiff of the match waits in the queue", () => {
    expect(step({ draft: { home: 4, away: 3 }, finishQueued: true })).toEqual({ kind: "queued" });
  });

  it("asks at once in a group match, also at a level score", () => {
    expect(step({ match: group })).toEqual({
      kind: "confirm",
      penalties: null,
      commands: [{ type: "finishMatch", matchId: group.id }],
    });
  });

  it("names the full result in the question", () => {
    const text = (p: { home: number; away: number }) => `${p.home}:${p.away} n. N.`;
    expect(resultLine({ home: 2, away: 2 }, { home: 4, away: 3 }, text)).toBe("2:2, 4:3 n. N.");
    expect(resultLine({ home: 2, away: 1 }, null, text)).toBe("2:1");
  });
});

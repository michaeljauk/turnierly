import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changedScores,
  createRotation,
  fieldLanes,
  PANEL_MS,
  type Panel,
  panelSequence,
  splitPages,
} from "../public/js/tv-panels.js";

const match = (
  id: string,
  field: number,
  status: string,
  score: { home: number; away: number } | null = null,
) => ({ id, field, status, score });

describe("fieldLanes", () => {
  it("names the live matches and the next scheduled match of each field", () => {
    const lanes = fieldLanes([
      match("a", 1, "final"),
      match("b", 1, "live"),
      match("c", 1, "scheduled"),
      match("d", 1, "scheduled"),
      match("e", 2, "live"),
      match("f", 2, "scheduled"),
    ]);
    expect(lanes.map((lane) => [lane.field, lane.live.map((m) => m.id), lane.next?.id])).toEqual([
      [1, ["b"], "c"],
      [2, ["e"], "f"],
    ]);
  });

  it("keeps a field that only has a next match and drops a field that is done", () => {
    const lanes = fieldLanes([
      match("a", 1, "final"),
      match("b", 2, "scheduled"),
      match("c", 3, "final"),
    ]);
    expect(lanes.map((lane) => lane.field)).toEqual([2]);
  });

  it("has no lane when every match is final", () => {
    expect(fieldLanes([match("a", 1, "final")])).toEqual([]);
  });
});

describe("splitPages", () => {
  it("gives the first pages one more item where the items do not divide", () => {
    expect(splitPages([1, 2, 3, 4, 5, 6], 4)).toEqual([[1, 2], [3, 4], [5], [6]]);
    expect(splitPages([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("puts everything on one page", () => {
    expect(splitPages(["a", "b"], 1)).toEqual([["a", "b"]]);
  });
});

describe("panelSequence", () => {
  it("shows live matches, every table page, then the plan", () => {
    expect(panelSequence({ tablePages: 2 })).toEqual([
      { kind: "now", page: 0 },
      { kind: "tables", page: 0 },
      { kind: "tables", page: 1 },
      { kind: "plan", page: 0 },
    ]);
  });

  it("has no table panel when the ranking is hidden", () => {
    expect(panelSequence({ tablePages: 0 }).map((panel) => panel.kind)).toEqual(["now", "plan"]);
  });
});

describe("changedScores", () => {
  it("names the matches whose score changed", () => {
    const before = [
      match("a", 1, "live", { home: 1, away: 0 }),
      match("b", 2, "live", { home: 0, away: 0 }),
    ];
    const after = [
      match("a", 1, "live", { home: 1, away: 1 }),
      match("b", 2, "live", { home: 0, away: 0 }),
    ];
    expect(changedScores(before, after)).toEqual(["a"]);
  });

  it("does not count the first score of a match that just started", () => {
    expect(
      changedScores([match("a", 1, "scheduled")], [match("a", 1, "live", { home: 0, away: 0 })]),
    ).toEqual([]);
  });

  it("does not count a match that is new", () => {
    expect(changedScores([], [match("a", 1, "live", { home: 1, away: 0 })])).toEqual([]);
  });
});

describe("createRotation", () => {
  const PANELS: Panel[] = panelSequence({ tablePages: 1 });
  let shown: string[];

  const start = (panels: Panel[] = PANELS) => {
    shown = [];
    const rotation = createRotation({
      show: (panel, { fresh }) => shown.push(`${panel.kind}${fresh ? "" : "*"}`),
    });
    rotation.set(panels);
    return rotation;
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the first panel at once and the next one every cycle, around to the first", () => {
    start();
    expect(shown).toEqual(["now"]);
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS);
    expect(shown).toEqual(["now", "tables", "plan", "now"]);
  });

  it("does not switch before the cycle is over", () => {
    start();
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(shown).toEqual(["now"]);
  });

  it("keeps the panel on screen and its timer when a new list still holds it", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    rotation.set(panelSequence({ tablePages: 1 }));
    expect(shown).toEqual(["now", "tables", "tables*"]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(shown.at(-1)).toBe("plan");
  });

  it("starts at the first panel when the new list lost the one on screen", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    rotation.set(panelSequence({ tablePages: 0 }));
    expect(shown.at(-1)).toBe("now");
  });

  it("puts the live panel back on screen after a goal and holds it for a full cycle", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS);
    expect(shown.at(-1)).toBe("plan");
    vi.advanceTimersByTime(PANEL_MS - 1);
    rotation.goal();
    expect(shown.at(-1)).toBe("now");
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(shown.at(-1)).toBe("now");
    vi.advanceTimersByTime(1);
    expect(shown.at(-1)).toBe("tables");
  });

  it("holds the live panel again when a goal falls while it is on screen", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS - 1);
    rotation.goal();
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(shown.at(-1)).toBe("now");
    expect(shown.filter((entry) => entry === "tables")).toEqual([]);
  });

  it("does not rotate a single panel and stops on request", () => {
    const rotation = start([{ kind: "now", page: 0 }]);
    vi.advanceTimersByTime(PANEL_MS * 3);
    expect(shown).toEqual(["now"]);
    const other = start();
    other.stop();
    vi.advanceTimersByTime(PANEL_MS * 3);
    expect(shown).toEqual(["now"]);
    rotation.stop();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changedScores,
  createRotation,
  fieldLanes,
  PANEL_MS,
  type Panel,
  layoutKey,
  pageOfField,
  panelSequence,
  splitPages,
  TICKER_WRAP_FROM,
  tickerColumns,
  tickerFits,
  tickerMatches,
  tickerName,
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
    expect(lanes.map((lane) => [lane.field, lane.live?.id, lane.next?.id])).toEqual([
      [1, "b", "c"],
      [2, "e", "f"],
    ]);
  });

  it("shows the live match that comes last in the plan when a field has two", () => {
    const lanes = fieldLanes([
      match("a", 1, "live"),
      match("b", 1, "live"),
      match("c", 1, "scheduled"),
    ]);
    expect(lanes.map((lane) => lane.live?.id)).toEqual(["b"]);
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
    expect(panelSequence({ nowPages: 1, tablePages: 2 })).toEqual([
      { kind: "now", page: 0 },
      { kind: "tables", page: 0 },
      { kind: "tables", page: 1 },
      { kind: "plan", page: 0 },
    ]);
  });

  it("shows every page of live matches before the tables", () => {
    expect(panelSequence({ nowPages: 2, tablePages: 1 })).toEqual([
      { kind: "now", page: 0 },
      { kind: "now", page: 1 },
      { kind: "tables", page: 0 },
      { kind: "plan", page: 0 },
    ]);
  });

  it("has no table panel when the ranking is hidden", () => {
    expect(panelSequence({ nowPages: 1, tablePages: 0 }).map((panel) => panel.kind)).toEqual([
      "now",
      "plan",
    ]);
  });
});

describe("tickerMatches", () => {
  const live = (id: string, field: number, number: number, status = "live") => ({
    id,
    field,
    number,
    status,
  });

  it("names every live match when no lane is on screen, in field order", () => {
    const matches = [live("b", 2, 4), live("a", 1, 3), live("c", 1, 1, "scheduled")];
    expect(tickerMatches(matches, []).map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("leaves out the matches that a lane on screen shows", () => {
    const [a, b, c] = [live("a", 1, 1), live("b", 2, 2), live("c", 3, 3)];
    expect(tickerMatches([a, b, c], [a, b]).map((m) => m.id)).toEqual(["c"]);
  });

  it("is empty while every live match is on screen", () => {
    const a = live("a", 1, 1);
    expect(tickerMatches([a], [a])).toEqual([]);
  });

  it("names the older live match of a field whose lane shows the newer one", () => {
    const [older, newer] = [live("a", 1, 1), live("b", 1, 2)];
    expect(tickerMatches([older, newer], [newer]).map((m) => m.id)).toEqual(["a"]);
  });
});

describe("pageOfField", () => {
  const runs = [[{ field: 1 }, { field: 2 }], [{ field: 3 }]];

  it("finds the page that holds the lane of a field", () => {
    expect(pageOfField(runs, 3)).toBe(1);
    expect(pageOfField(runs, 2)).toBe(0);
  });

  it("falls back to the first page for an unknown field", () => {
    expect(pageOfField(runs, 9)).toBe(0);
  });
});

describe("layoutKey", () => {
  const snapshot = (home: number, name = "Cup") => ({
    matches: [{ id: "a", score: { home, away: 0 } }],
    groups: [],
    teams: [],
    tournament: { name },
  });

  it("stays the same for a snapshot with the same content", () => {
    expect(layoutKey(snapshot(1))).toBe(layoutKey(snapshot(1)));
  });

  it("changes with a score and with the tournament name", () => {
    expect(layoutKey(snapshot(2))).not.toBe(layoutKey(snapshot(1)));
    expect(layoutKey(snapshot(1, "Other"))).not.toBe(layoutKey(snapshot(1)));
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
  const PANELS: Panel[] = panelSequence({ nowPages: 1, tablePages: 1 });
  let shown: string[];
  /** The time on screen that each `show` call reported. */
  let elapsed: number[];

  const start = (panels: Panel[] = PANELS) => {
    shown = [];
    elapsed = [];
    const rotation = createRotation({
      show: (panel, state) => {
        shown.push(`${panel.kind}${state.fresh ? "" : "*"}`);
        elapsed.push(state.elapsed);
      },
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
    rotation.set(panelSequence({ nowPages: 1, tablePages: 1 }));
    expect(shown).toEqual(["now", "tables", "tables*"]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(shown.at(-1)).toBe("plan");
  });

  it("keeps the deadline when the count of panels changes, and reports the time on screen", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS - 1000);
    rotation.set(panelSequence({ nowPages: 1, tablePages: 2 }));
    expect(shown.at(-1)).toBe("tables*");
    expect(elapsed.at(-1)).toBe(PANEL_MS - 1000);
    vi.advanceTimersByTime(999);
    expect(shown.at(-1)).toBe("tables*");
    vi.advanceTimersByTime(1);
    expect(shown.at(-1)).toBe("tables");
  });

  it("keeps the deadline when the panel on screen moves to another place", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS - 1000);
    rotation.set(panelSequence({ nowPages: 2, tablePages: 1 }));
    expect(elapsed.at(-1)).toBe(PANEL_MS - 1000);
    vi.advanceTimersByTime(1000);
    expect(shown.at(-1)).toBe("plan");
  });

  it("moves on although the list changes its count every second", () => {
    const rotation = start();
    const seen = new Set<string>();
    for (let second = 1; second <= 120; second++) {
      vi.advanceTimersByTime(1000);
      rotation.set(panelSequence({ nowPages: 1, tablePages: 1 + (second % 3) }));
      seen.add(shown.at(-1)!.replaceAll("*", ""));
    }
    expect(seen.has("tables")).toBe(true);
  });

  it("starts at the first panel when the new list lost the one on screen", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    rotation.set(panelSequence({ nowPages: 1, tablePages: 0 }));
    expect(shown.at(-1)).toBe("now");
  });

  it("puts the live panel back on screen after a goal and holds it for a full cycle", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS);
    vi.advanceTimersByTime(PANEL_MS);
    expect(shown.at(-1)).toBe("plan");
    vi.advanceTimersByTime(PANEL_MS - 1);
    rotation.goal({ kind: "now", page: 0 });
    expect(shown.at(-1)).toBe("now");
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(shown.at(-1)).toBe("now");
    vi.advanceTimersByTime(1);
    expect(shown.at(-1)).toBe("tables");
  });

  it("holds the page of the scoring field, not the first live page", () => {
    shown = [];
    const rotation = createRotation({
      show: (panel) => shown.push(`${panel.kind}${panel.page}`),
    });
    rotation.set(panelSequence({ nowPages: 2, tablePages: 0 }));
    rotation.goal({ kind: "now", page: 1 });
    expect(shown).toEqual(["now0", "now1"]);
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(shown.at(-1)).toBe("now1");
  });

  it("holds the live panel again when a goal falls while it is on screen", () => {
    const rotation = start();
    vi.advanceTimersByTime(PANEL_MS - 1);
    rotation.goal({ kind: "now", page: 0 });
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

describe("tickerColumns", () => {
  it("keeps one line while every name shows enough of itself", () => {
    expect([0, 1, 5, 7].map((liveCount) => tickerColumns({ liveCount, fits: true }))).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("keeps one line below the wrap threshold, whatever the names need", () => {
    expect(
      [0, 1, TICKER_WRAP_FROM - 1].map((liveCount) => tickerColumns({ liveCount, fits: false })),
    ).toEqual([0, 0, 0]);
  });

  it("spreads three or more live matches over two lines when one line does not fit", () => {
    expect([3, 4, 5, 6, 7].map((liveCount) => tickerColumns({ liveCount, fits: false }))).toEqual([
      2, 2, 3, 3, 4,
    ]);
  });
});

describe("tickerFits", () => {
  it("accepts whole names and names with at least 10 characters", () => {
    expect(tickerFits({ visibleChars: [Infinity, 10, 12], overflowing: false })).toBe(true);
    expect(tickerFits({ visibleChars: [], overflowing: false })).toBe(true);
  });

  it("rejects one name that shows 9 characters or fewer", () => {
    expect(tickerFits({ visibleChars: [Infinity, 9], overflowing: false })).toBe(false);
  });

  it("rejects a line that is wider than its room although every name shows whole", () => {
    expect(tickerFits({ visibleChars: [Infinity, Infinity], overflowing: true })).toBe(false);
  });
});

describe("tickerName", () => {
  const team = { name: "Sportverein Example Nord", shortName: "SV Example" };

  it("keeps the name while it shows at least 10 characters", () => {
    expect(tickerName({ ...team, visibleChars: 10 })).toBe(team.name);
    expect(tickerName({ ...team, visibleChars: Infinity })).toBe(team.name);
  });

  it("falls back to the short name when the name would show 9 characters or fewer", () => {
    expect(tickerName({ ...team, visibleChars: 9 })).toBe("SV Example");
  });

  it("keeps the name for a team without a short name or with a short name equal to the name", () => {
    expect(tickerName({ name: team.name, shortName: team.name, visibleChars: 3 })).toBe(team.name);
  });
});

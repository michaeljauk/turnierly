import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** The least of a DOM that `h` in core.js needs: elements and text nodes with children. */
class FakeNode {
  children: FakeNode[] = [];
  attrs: Record<string, string> = {};
  textContent = "";
  constructor(readonly tag: string) {}
  append(...nodes: FakeNode[]) {
    this.children.push(...nodes);
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  addEventListener() {}
  find(predicate: (node: FakeNode) => boolean): FakeNode[] {
    return [this, ...this.children.flatMap((child) => child.find(predicate))].filter(predicate);
  }
}

const ui = {
  locale: "de",
  ui: {
    plan: {
      statusLive: "live",
      afterPenalties: "{home}:{away} n. N.",
      fieldShort: "F{n}",
    },
    schedule: {
      match: "",
      time: "",
      field: "",
      group: "",
      home: "",
      away: "",
      result: "",
    },
  },
};

const snapshot = {
  teams: [{ id: "a", name: "FC Example" }],
  groups: [{ id: "ga", name: "A" }],
  stages: [],
  matches: [
    {
      id: "m1",
      number: 1,
      groupId: "ga",
      field: 1,
      scheduledAt: "2026-11-30T14:15",
      status: "live",
      home: { kind: "team", teamId: "a" },
      away: { kind: "team", teamId: "a" },
      score: { home: 2, away: 2 },
      penalties: { home: 4, away: 3 },
    },
  ],
};

describe("schedule score cell", () => {
  let scheduleTable: typeof import("../public/js/views.js").scheduleTable;

  beforeAll(async () => {
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("document", {
      createElement: (tag: string) => new FakeNode(tag),
      createTextNode: (text: string) => Object.assign(new FakeNode("#text"), { textContent: text }),
      getElementById: (id: string) =>
        id === "turnierwand-ui" ? { textContent: JSON.stringify(ui) } : null,
    });
    ({ scheduleTable } = await import("../public/js/views.js"));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  /** The class of each element in the score cell, in order. */
  const cellOrder = (options: object) => {
    const table = scheduleTable(snapshot, {}, options) as FakeNode;
    const cell = table.find((node) => node.attrs.class === "num score-cell")[0]!;
    return cell.children.filter((child) => child.tag === "span").map((child) => child.attrs.class);
  };

  it("puts the penalty text before the live badge outside the full TV view", () => {
    expect(cellOrder({})).toEqual(["score-pen", "live-badge"]);
    expect(cellOrder({ short: true })).toEqual(["score-pen", "live-badge"]);
  });

  it("puts the live badge before the penalty text where the penalty text sits below", () => {
    expect(cellOrder({ penaltyBelow: true })).toEqual(["live-badge", "score-pen"]);
  });
});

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
    fieldNouns: {
      field: { one: "Feld", many: "Felder", short: "F", textOne: "Feld", textMany: "Felder" },
    },
    plan: {
      statusLive: "live",
      afterPenalties: "{home}:{away} n. N.",
      fieldShort: "{short}{n}",
    },
    schedule: {
      match: "",
      time: "",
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
      querySelector: () => null,
      addEventListener: () => {},
    });
    ({ scheduleTable } = await import("../public/js/views.js"));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  /** The score cell in order: the text of each text node and of each element with its class. */
  const cellOrder = (options: object) => {
    const table = scheduleTable(snapshot, {}, options) as FakeNode;
    const cell = table.find((node) => node.attrs.class === "num score-cell")[0]!;
    return cell.children.map((child) =>
      child.tag === "#text" ? child.textContent : `${child.attrs.class}: ${child.textContent}`,
    );
  };

  it("shows the score, then the penalty text and the live badge outside the full TV view", () => {
    const order = ["2:2", " ", "score-pen: (4:3 n. N.)", "live-badge: live"];
    expect(cellOrder({})).toEqual(order);
    expect(cellOrder({ short: true })).toEqual(order);
  });

  it("shows the score, then the live badge and the penalty text where the penalty text sits below", () => {
    expect(cellOrder({ penaltyBelow: true })).toEqual([
      "2:2",
      "live-badge: live",
      " ",
      "score-pen: (4:3 n. N.)",
    ]);
  });

  /** The classes of the group cell span of a plan whose only group has this name. */
  const groupLabelClass = (name: string) => {
    const named = { ...snapshot, groups: [{ id: "ga", name }] };
    const table = scheduleTable(named, {}, {}) as FakeNode;
    const cell = table.find((node) => node.tag === "td" && node.attrs.title === name)[0]!;
    return cell.children[0]!.attrs.class;
  };

  it("marks a long group or stage label, so that the TV view can set it smaller", () => {
    expect(groupLabelClass("Gruppe A")).toBe("clamp");
    expect(groupLabelClass("Finale")).toBe("clamp");
    expect(groupLabelClass("Finalrunde")).toBe("clamp long-label");
    expect(groupLabelClass("Spiel um Platz 3")).toBe("clamp long-label");
  });
});

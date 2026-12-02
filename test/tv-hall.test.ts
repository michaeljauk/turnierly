import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { PANEL_MS } from "../public/js/tv-panels.js";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

// createHall runs against a fake page. A panel "overflows" when the test says so: that is the
// measurement the browser would give for a tournament that does not fit one screen.

type Score = { home: number; away: number } | null;

function snapshot(options: { goals?: number; groups?: number; fields?: number } = {}) {
  const groups = Array.from({ length: options.groups ?? 2 }, (_, i) => ({
    id: `g${i}`,
    name: `Gruppe ${String.fromCharCode(65 + i)}`,
    table: {
      complete: false,
      rows: [
        {
          teamId: `a${i}`,
          rank: 1,
          played: 0,
          won: 0,
          drawn: 0,
          lost: 0,
          goalsFor: 0,
          goalsAgainst: 0,
          goalDifference: 0,
          points: 0,
        },
      ],
    },
    liveTable: null,
  }));
  const score = (home: number): Score => ({ home, away: 0 });
  const fields = options.fields ?? 2;
  return {
    version: 1,
    tournament: { name: "Example Cup" },
    teams: groups.flatMap((g, i) => [
      { id: `a${i}`, name: `Team A${i}`, shortName: null },
      { id: `b${i}`, name: `Team B${i}`, shortName: null },
    ]),
    groups,
    stages: [],
    matches: Array.from({ length: fields * 2 }, (_, i) => ({
      id: `m${i}`,
      number: i + 1,
      groupId: "g0",
      field: (i % fields) + 1,
      scheduledAt: "2027-01-09T09:00",
      status: i < fields ? "live" : "scheduled",
      home: { kind: "team", teamId: "a0" },
      away: { kind: "team", teamId: "b0" },
      score: i < fields ? score(options.goals ?? 0) : null,
      penalties: null,
    })),
  };
}

type Setup = {
  /** The ranking is hidden: the page has no table panel. */
  noTables?: boolean;
  /** The page is a phone: it scrolls. */
  phone?: boolean;
  /** How many group tables fit the table panel when it is shown alone. */
  tablesFit?: number;
  /** Whether live matches and tables fit side by side. */
  sideBySideFits?: boolean;
};

async function openHall(setup: Setup = {}) {
  vi.resetModules();
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
  });
  const panels = Object.fromEntries(
    ["now", "tables", "plan"].map((kind) => [kind, page.slot(`panel-${kind}`)]),
  ) as Record<"now" | "tables" | "plan", FakeNode>;
  const rotating = () => page.slot("hall").dataset.rotation === "on";
  const shownGroups = () => page.slot("tables").find((n) => n.tag === "h3").length;
  const overflow = (node: FakeNode) => {
    Object.defineProperty(node, "clientHeight", { get: () => 100 });
    Object.defineProperty(node, "scrollHeight", {
      get: () => {
        if (node === panels.tables && rotating()) {
          return shownGroups() > (setup.tablesFit ?? 99) ? 200 : 100;
        }
        return rotating() || setup.sideBySideFits !== false ? 100 : 200;
      },
    });
  };
  overflow(panels.now);
  overflow(panels.tables);
  const query = page.querySelector;
  page.querySelector = (selector) =>
    setup.noTables && selector === '[data-slot="panel-tables"]' ? null : query(selector);
  page.slot("qr").dataset.url = "https://hall.example/t/example-cup";
  page.slot("foot-name");
  const drawn: object[] = [];
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("document", page);
  const { createHall } = await import("../public/js/tv-hall.js");
  const hall = createHall({
    plan: { render: (next) => void drawn.push(next) },
    scrolls: () => setup.phone ?? false,
  });
  return {
    hall,
    drawn,
    panels,
    page,
    /** The panels on screen. */
    visible: () =>
      Object.entries(panels)
        .filter(([, node]) => !node.hidden)
        .map(([kind]) => kind),
    rotating,
    lanes: () => page.slot("lanes").find((n) => n.attrs.class === "lane"),
    progress: () => page.slot("progress").children,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("hall view that fits", () => {
  it("shows live matches and tables side by side and does not rotate", async () => {
    const hall = await openHall();
    hall.hall.render(snapshot());
    expect(hall.visible()).toEqual(["now", "tables"]);
    expect(hall.rotating()).toBe(false);
    expect(hall.progress()).toEqual([]);
    vi.advanceTimersByTime(PANEL_MS * 3);
    expect(hall.visible()).toEqual(["now", "tables"]);
  });

  it("draws one lane per field with the live and the next match", async () => {
    const hall = await openHall();
    hall.hall.render(snapshot({ fields: 2 }));
    const lanes = hall.lanes();
    expect(lanes).toHaveLength(2);
    expect(lanes[0]?.text()).toContain("Feld 1");
    expect(
      lanes[0]?.find((n) => n.attrs.class === "lane-live")[0]?.find((n) => n.tag === "li"),
    ).toHaveLength(1);
    expect(lanes[1]?.text()).toContain("Feld 2");
  });

  it("draws the QR code of the plan address from the page", async () => {
    const hall = await openHall();
    expect(hall.page.slot("qr").find((n) => n.tag === "svg")).toHaveLength(1);
    expect(hall.page.slot("qr").find((n) => n.tag === "svg")[0]?.attrs["aria-label"]).toContain(
      "https://hall.example/t/example-cup",
    );
  });

  it("shows live matches and plan below each other on a phone, without a table panel", async () => {
    const hall = await openHall({ phone: true, noTables: true });
    hall.hall.render(snapshot());
    expect(hall.visible()).toEqual(["now", "plan"]);
    expect(hall.rotating()).toBe(false);
    expect(hall.drawn).toHaveLength(1);
  });

  it("does not rotate on a phone even when the panels are tall", async () => {
    const hall = await openHall({ phone: true, sideBySideFits: false });
    hall.hall.render(snapshot());
    expect(hall.rotating()).toBe(false);
    expect(hall.visible()).toEqual(["now", "tables"]);
  });
});

describe("hall view that does not fit", () => {
  it("rotates live matches, tables and plan, one panel at a time", async () => {
    const hall = await openHall({ sideBySideFits: false });
    hall.hall.render(snapshot());
    expect(hall.rotating()).toBe(true);
    expect(hall.visible()).toEqual(["now"]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.visible()).toEqual(["tables"]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.visible()).toEqual(["plan"]);
    expect(hall.drawn).toHaveLength(1);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.visible()).toEqual(["now"]);
  });

  it("shows one progress mark per panel and marks the one on screen", async () => {
    const hall = await openHall({ sideBySideFits: false });
    hall.hall.render(snapshot());
    expect(hall.progress().map((li) => li.attrs.class)).toEqual(["on", undefined, undefined]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.progress().map((li) => li.attrs.class)).toEqual([undefined, "on", undefined]);
  });

  it("splits the tables into the fewest pages that each fit", async () => {
    const hall = await openHall({ sideBySideFits: false, tablesFit: 2 });
    hall.hall.render(snapshot({ groups: 5 }));
    expect(hall.progress()).toHaveLength(5);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.page.slot("tables").find((n) => n.tag === "h3")).toHaveLength(2);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.page.slot("tables").find((n) => n.tag === "h3")).toHaveLength(2);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.page.slot("tables").find((n) => n.tag === "h3")).toHaveLength(1);
  });

  it("rotates live matches and plan when the ranking is hidden", async () => {
    const hall = await openHall({ noTables: true });
    hall.hall.render(snapshot());
    expect(hall.rotating()).toBe(true);
    expect(hall.visible()).toEqual(["now"]);
    vi.advanceTimersByTime(PANEL_MS);
    expect(hall.visible()).toEqual(["plan"]);
  });

  it("keeps the live panel on screen for a full cycle after a goal, from any panel", async () => {
    const hall = await openHall({ sideBySideFits: false });
    hall.hall.render(snapshot());
    vi.advanceTimersByTime(PANEL_MS * 2);
    expect(hall.visible()).toEqual(["plan"]);
    vi.advanceTimersByTime(PANEL_MS / 2);
    hall.hall.render(snapshot({ goals: 1 }));
    expect(hall.visible()).toEqual(["now"]);
    vi.advanceTimersByTime(PANEL_MS - 1);
    expect(hall.visible()).toEqual(["now"]);
    vi.advanceTimersByTime(1);
    expect(hall.visible()).toEqual(["tables"]);
  });

  it("does not hold the panel for a new snapshot without a goal", async () => {
    const hall = await openHall({ sideBySideFits: false });
    hall.hall.render(snapshot());
    vi.advanceTimersByTime(PANEL_MS - 1);
    hall.hall.render(snapshot());
    vi.advanceTimersByTime(1);
    expect(hall.visible()).toEqual(["tables"]);
  });

  it("goes back to the side-by-side view when the content fits again", async () => {
    const setup: Setup = { sideBySideFits: false };
    const hall = await openHall(setup);
    hall.hall.render(snapshot());
    expect(hall.rotating()).toBe(true);
    setup.sideBySideFits = true;
    hall.hall.render(snapshot());
    expect(hall.rotating()).toBe(false);
    expect(hall.visible()).toEqual(["now", "tables"]);
    vi.advanceTimersByTime(PANEL_MS * 2);
    expect(hall.visible()).toEqual(["now", "tables"]);
  });
});

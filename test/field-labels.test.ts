import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * A tournament with one field names no field: not in a match line, not in a column and not in the
 * heading of a print stage. With several fields, the lines and the column name it, with the word
 * the tournament chose (field, table, court).
 */

vi.mock("../public/js/live.js", () => ({ connectLive: () => ({}) }));

const [appCss = ""] = Object.values(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

const match = (n: number, field: number, status: string) => ({
  id: `m${n}`,
  number: n,
  groupId: "ga",
  field,
  scheduledAt: "2027-01-09T09:00",
  status,
  home: { kind: "team", teamId: "a" },
  away: { kind: "team", teamId: "b" },
  score: status === "scheduled" ? null : { home: 1, away: 0 },
  penalties: null,
});

const snapshotOf = (fields: number[]) => ({
  teams: [
    { id: "a", name: "FC Alpha" },
    { id: "b", name: "FC Beta" },
  ],
  groups: [{ id: "ga", name: "Gruppe A" }],
  stages: [],
  matches: fields.map((field, i) => match(i + 1, field, i === 0 ? "live" : "final")),
});

let views: typeof import("../public/js/views.js");
beforeAll(async () => {
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal(
    "document",
    new FakeDocument({ ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) } }),
  );
  views = await import("../public/js/views.js");
});
afterAll(() => vi.unstubAllGlobals());

const lineFields = (snapshot: ReturnType<typeof snapshotOf>, options = {}) =>
  snapshot.matches.map((m) =>
    (views.matchItem(snapshot, m, options) as unknown as FakeNode)
      .find((n) => n.attrs.class === "match-field")
      .map((n) => n.text()),
  );

describe("field in a match line", () => {
  it("is left out when the tournament has one field", () => {
    expect(lineFields(snapshotOf([1, 1]))).toEqual([[], []]);
  });

  it("names the field with several fields", () => {
    expect(lineFields(snapshotOf([1, 2]))).toEqual([["Feld 1"], ["Feld 2"]]);
  });

  it("is left out where the caller says that a heading names it", () => {
    expect(lineFields(snapshotOf([1, 2]), { field: false })).toEqual([[], []]);
  });
});

describe("field column of the schedule", () => {
  const tableClass = (snapshot: object, filter = {}, options = {}) =>
    (views.scheduleTable(snapshot as never, filter, options) as unknown as FakeNode).find(
      (n) => n.tag === "table",
    )[0]?.attrs.class;

  it("is hidden when the tournament has one field", () => {
    expect(tableClass(snapshotOf([1, 1]))).toContain("no-field");
  });

  it("shows with several fields, also for a filter that leaves one field", () => {
    expect(tableClass(snapshotOf([1, 2]))).not.toContain("no-field");
    expect(tableClass(snapshotOf([1, 2]), { team: "a" })).not.toContain("no-field");
  });

  it("follows the caller where the snapshot holds only some matches", () => {
    expect(tableClass(snapshotOf([1, 1]), {}, { hideField: false })).not.toContain("no-field");
    expect(tableClass(snapshotOf([1, 2]), {}, { hideField: true })).toContain("no-field");
  });

  it("is hidden by the style sheet of every page, not only of the TV", () => {
    expect(appCss).toMatch(
      /\n\.schedule\.no-field th:nth-child\(3\),\n\.schedule\.no-field td:nth-child\(3\) \{\n {2}display: none;/,
    );
  });
});

describe("heading of the final stage in print", () => {
  it("names no field when the tournament has one field", () => {
    expect(views.bracketHeading([{ field: 1 }], [{ field: 1 }], "field")).toBe("Finalrunde");
  });

  it("names the field of a stage that uses one of several fields", () => {
    expect(views.bracketHeading([{ field: 1 }, { field: 2 }], [{ field: 2 }], "field")).toBe(
      "Finalrunde · Feld 2",
    );
    expect(views.bracketHeading([{ field: 1 }, { field: 2 }], [{ field: 2 }], "table")).toBe(
      "Finalrunde · Tisch 2",
    );
  });

  it("names no field for a stage that uses several", () => {
    const both = [{ field: 1 }, { field: 2 }];
    expect(views.bracketHeading(both, both, "field")).toBe("Finalrunde");
  });
});

describe("print page", () => {
  /** Draws the print page of a tournament whose matches sit on `fields`; the last one is a final. */
  async function printPage(fields: number[], fieldNoun = "field") {
    vi.resetModules();
    const base = snapshotOf(fields);
    const snapshot = {
      ...base,
      tournament: {
        name: "Example Cup",
        date: "2027-01-09",
        venue: "Hall",
        hideRanking: true,
        fieldNoun,
      },
      matches: base.matches.map((m, i) => (i === fields.length - 1 ? { ...m, groupId: null } : m)),
    };
    const page = new FakeDocument({
      ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
      data: { "turnierwand-snapshot": snapshot },
    });
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("document", page);
    vi.stubGlobal("location", { pathname: "/t/example-cup/print", origin: "https://hall.example" });
    await import("../public/js/print.js");
    const sections = page.slot("schedule").find((n) => n.attrs.class === "print-group");
    return sections.map((section) => ({
      heading: section.find((n) => n.tag === "h3")[0]?.text(),
      noField: section.find((n) => n.tag === "table")[0]?.attrs.class?.includes("no-field"),
    }));
  }

  it("names no field in a table or a stage heading when the tournament has one field", async () => {
    expect(await printPage([1, 1, 1])).toEqual([
      { heading: "Gruppe A", noField: true },
      { heading: "Finalrunde", noField: true },
    ]);
  });

  it("keeps the field column of a final stage that uses one of several fields", async () => {
    expect(await printPage([1, 2, 1])).toEqual([
      { heading: "Gruppe A", noField: false },
      { heading: "Finalrunde · Feld 1", noField: false },
    ]);
  });

  it("names a table in the stage heading of a tournament with tables", async () => {
    expect(await printPage([1, 2, 1], "table")).toEqual([
      { heading: "Gruppe A", noField: false },
      { heading: "Finalrunde · Tisch 1", noField: false },
    ]);
  });
});

describe("a tournament with tables", () => {
  const tables = (fields: number[]) => ({
    ...snapshotOf(fields),
    tournament: { fieldNoun: "table" },
  });
  const schedule = (snapshot: object, options = {}) =>
    views.scheduleTable(snapshot as never, {}, options) as unknown as FakeNode;
  const column = (table: FakeNode) =>
    table.querySelectorAll("tbody tr").map((row) => row.querySelectorAll("td")[2]?.text());

  it("names the table in every match line with four tables", () => {
    expect(lineFields(tables([1, 2, 3, 4]))).toEqual([
      ["Tisch 1"],
      ["Tisch 2"],
      ["Tisch 3"],
      ["Tisch 4"],
    ]);
  });

  it("names no table with one table", () => {
    expect(lineFields(tables([1, 1]))).toEqual([[], []]);
  });

  it("heads the column Tisch, with chips and short names that say T", () => {
    const table = schedule(tables([1, 2, 3, 4]));
    expect(table.querySelectorAll("th")[2]?.text()).toBe("Tisch");
    expect(table.querySelectorAll(".field-chip").map((chip) => chip.text())).toEqual([
      "Tisch 1",
      "Tisch 2",
      "Tisch 3",
      "Tisch 4",
    ]);
    expect(column(schedule(tables([1, 2, 3, 4]), { fieldShort: true }))).toEqual([
      "T1",
      "T2",
      "T3",
      "T4",
    ]);
  });
});

describe("public page of a tournament with four tables", () => {
  it("names the table of each live match and heads the schedule column Tisch", async () => {
    vi.resetModules();
    const base = snapshotOf([1, 2, 3, 4]);
    const snapshot = {
      ...base,
      version: 1,
      tournament: {
        name: "Example Cup",
        date: "2027-01-09",
        venue: null,
        // The test snapshot has no group tables.
        hideRanking: true,
        fieldNoun: "table",
      },
      matches: base.matches.map((m) => ({ ...m, status: "live", score: { home: 0, away: 0 } })),
      live: base.matches.map((m) => m.id),
      next: [],
      recent: [],
      finalRanking: { rows: [], complete: false },
    };
    const page = new FakeDocument({
      ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
      data: { "turnierwand-snapshot": snapshot },
    });
    const filters = page.slot("filters");
    for (const name of ["group", "team"]) {
      const select = new FakeNode("select");
      select.append(new FakeNode("option"));
      filters.elements[name] = select;
    }
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("location", { pathname: "/t/example-cup", search: "", origin: "https://x.test" });
    vi.stubGlobal("history", { replaceState: () => {} });
    vi.stubGlobal("document", page);
    await import("../public/js/public.js");
    expect(
      page
        .slot("live")
        .find((n) => n.attrs.class === "match-field")
        .map((n) => n.text()),
    ).toEqual(["Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"]);
    expect(page.slot("schedule").querySelectorAll("th")[2]?.text()).toBe("Tisch");
  });
});

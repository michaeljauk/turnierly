import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * A tournament with one field names no field: not in a match line, not in a column and not in the
 * heading of a print stage. With several fields, the lines and the column name it.
 */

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
    expect(views.bracketHeading([{ field: 1 }], [{ field: 1 }])).toBe("Finalrunde");
  });

  it("names the field of a stage that uses one of several fields", () => {
    expect(views.bracketHeading([{ field: 1 }, { field: 2 }], [{ field: 2 }])).toBe(
      "Finalrunde · Feld 2",
    );
  });

  it("names no field for a stage that uses several", () => {
    const both = [{ field: 1 }, { field: 2 }];
    expect(views.bracketHeading(both, both)).toBe("Finalrunde");
  });
});

describe("print page", () => {
  /** Draws the print page of a tournament whose matches sit on `fields`; the last one is a final. */
  async function printPage(fields: number[]) {
    vi.resetModules();
    const base = snapshotOf(fields);
    const snapshot = {
      ...base,
      tournament: { name: "Example Cup", date: "2027-01-09", venue: "Hall", hideRanking: true },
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
});

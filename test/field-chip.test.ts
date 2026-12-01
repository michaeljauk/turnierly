import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hasSeveralFields } from "../public/js/field-chip.js";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * Two matches at the same time on two fields look like a clash on a phone, where the schedule has
 * no field column. Every row then carries a chip with its field, but only when there is more than
 * one field.
 */

/** The page style sheet as text, read by Vite at test time. */
const [appCss = ""] = Object.values(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

const match = (n: number, field: number) => ({
  id: `m${n}`,
  number: n,
  groupId: "ga",
  field,
  scheduledAt: "2027-01-09T09:00",
  status: "scheduled",
  home: { kind: "team", teamId: "a" },
  away: { kind: "team", teamId: "b" },
  score: null,
  penalties: null,
});

const snapshotOf = (fields: number[]) => ({
  teams: [
    { id: "a", name: "FC Alpha" },
    { id: "b", name: "FC Beta" },
  ],
  groups: [{ id: "ga", name: "Gruppe A" }],
  stages: [],
  matches: fields.map((field, i) => match(i + 1, field)),
});

describe("hasSeveralFields", () => {
  it("is true only when the matches use more than one field", () => {
    expect(hasSeveralFields([{ field: 1 }, { field: 1 }])).toBe(false);
    expect(hasSeveralFields([{ field: 1 }, { field: 2 }])).toBe(true);
    expect(hasSeveralFields([])).toBe(false);
  });
});

describe("schedule rows", () => {
  let scheduleTable: typeof import("../public/js/views.js").scheduleTable;

  beforeAll(async () => {
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal(
      "document",
      new FakeDocument({ ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) } }),
    );
    ({ scheduleTable } = await import("../public/js/views.js"));
  });
  afterAll(() => vi.unstubAllGlobals());

  const chips = (snapshot: object, filter = {}) =>
    (scheduleTable(snapshot as never, filter, {}) as unknown as FakeNode)
      .querySelectorAll("tbody tr")
      .map((row) => row.querySelectorAll(".field-chip").map((chip) => chip.text()));

  it("shows the field of every row when there are two fields", () => {
    expect(chips(snapshotOf([1, 2, 1]))).toEqual([["Feld 1"], ["Feld 2"], ["Feld 1"]]);
  });

  it("shows no chip when there is one field", () => {
    expect(chips(snapshotOf([1, 1, 1]))).toEqual([[], [], []]);
  });

  it("keeps the chips when a filter leaves rows of one field", () => {
    const rows = chips(snapshotOf([1, 2]), { team: "a" });
    expect(rows).toEqual([["Feld 1"], ["Feld 2"]]);
  });
});

describe("style sheet", () => {
  /** The phone block that stacks the public schedule. */
  const phoneBlock = (() => {
    const anchor = appCss.indexOf(".schedule td:nth-child(3)");
    return appCss.slice(
      appCss.lastIndexOf("@media (width <= 600px)", anchor),
      appCss.indexOf("\n}\n", anchor),
    );
  })();

  it("hides the chip by default and shows it in the phone layout of the schedules", () => {
    expect(appCss).toMatch(/\n\.field-chip \{\n  display: none;/);
    expect(phoneBlock).toMatch(
      /\.field-chip,[^{]*\.data\.schedule-edit \.field-chip \{\n    display: inline-block;/,
    );
  });
});

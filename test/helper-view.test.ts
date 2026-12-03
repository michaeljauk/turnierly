import { describe, expect, it } from "vitest";
import { fieldOf, helperLinkUrl, helperView } from "../public/js/helper-view.js";

/** Which matches the helper page shows for a link of one field and for all fields. */

type Status = "scheduled" | "live" | "final";
const match = (id: string, field: number, status: Status) => ({ id, field, status });

/** Two fields; matches 1 and 2 run, 3 to 8 wait, 0a and 0b are over. */
const snapshot = {
  matches: [
    match("0a", 1, "final"),
    match("0b", 2, "final"),
    match("1", 1, "live"),
    match("2", 2, "live"),
    match("3", 1, "scheduled"),
    match("4", 2, "scheduled"),
    match("5", 1, "scheduled"),
    match("6", 2, "scheduled"),
    match("7", 1, "scheduled"),
    match("8", 2, "scheduled"),
  ],
  live: ["1", "2"],
  recent: ["0b", "0a"],
};

const cards = (view: ReturnType<typeof helperView>) =>
  view.kind === "field"
    ? [view.current, view.next, ...view.more].flatMap((c) => (c ? [c] : []))
    : view.fields.flatMap((f) => f.cards);

describe("a helper link for one field", () => {
  it("shows no match and no action of the other field, with a live match on each field", () => {
    const view = helperView(snapshot, 1);
    expect(cards(view).map((c) => c.match.field)).toEqual(cards(view).map(() => 1));
    expect(cards(view).some((c) => c.match.field === 2)).toBe(false);
  });

  it("shows the live match big, the next one below it and folds the rest", () => {
    const view = helperView(snapshot, 1);
    if (view.kind !== "field") throw new Error("field view expected");
    expect(view.current?.match.id).toBe("1");
    expect(view.current?.kind).toBe("live");
    expect(view.next?.match.id).toBe("3");
    expect(view.more.map((c) => c.match.id)).toEqual(["5", "7", "0a"]);
  });

  it("offers no Anpfiff on the field while a match runs there", () => {
    const view = helperView(snapshot, 1);
    expect(cards(view).filter((c) => c.canStart)).toEqual([]);
  });

  it("makes the next match the current one when nothing runs on the field", () => {
    const idle = {
      ...snapshot,
      matches: snapshot.matches.map((m) => (m.id === "1" ? { ...m, status: "final" } : m)),
      live: ["2"],
      recent: ["1", "0b", "0a"],
    };
    const view = helperView(idle, 1);
    if (view.kind !== "field") throw new Error("field view expected");
    expect(view.current).toMatchObject({ kind: "upcoming", canStart: true, lead: true });
    expect(view.current?.match.id).toBe("3");
    expect(view.next).toMatchObject({ canStart: true, lead: false });
    expect(view.next?.match.id).toBe("5");
  });
});

describe("a helper link for every field", () => {
  it("keeps the matches of today's view and groups them by field", () => {
    const view = helperView(snapshot, null);
    if (view.kind !== "all") throw new Error("all view expected");
    expect(view.fields.map((f) => [f.field, f.cards.map((c) => c.match.id)])).toEqual([
      [1, ["1", "3", "5", "0a"]],
      [2, ["2", "4", "6", "0b"]],
    ]);
    expect(view.fields.map((f) => f.cards.filter((c) => c.lead).map((c) => c.match.id))).toEqual([
      ["3"],
      ["4"],
    ]);
  });
});

describe("a plan with one field", () => {
  const onOneField = {
    matches: [
      match("0", 1, "final"),
      match("1", 1, "live"),
      match("2", 1, "scheduled"),
      match("3", 1, "scheduled"),
      match("4", 1, "scheduled"),
    ],
    live: ["1"],
    recent: ["0"],
  };

  it("shows the view of that field for a link without a field", () => {
    const view = helperView(onOneField, null);
    if (view.kind !== "field") throw new Error("field view expected");
    expect(view.current?.match.id).toBe("1");
    expect(view.next?.match.id).toBe("2");
    expect(view.more.map((c) => c.match.id)).toEqual(["3", "4", "0"]);
  });

  it("shows the same view for a link that names the field", () => {
    expect(helperView(onOneField, 1)).toEqual(helperView(onOneField, null));
  });

  it("keeps the view of every field for a plan with several fields", () => {
    expect(helperView(snapshot, null).kind).toBe("all");
  });

  it("keeps the view of every field while the plan has no match", () => {
    expect(helperView({ matches: [], live: [], recent: [] }, null)).toEqual({
      kind: "all",
      fields: [],
    });
  });
});

describe("Anpfiff on a field with a live match", () => {
  it("is offered in neither view, and on a free field in both", () => {
    const oneFieldLive = {
      ...snapshot,
      matches: snapshot.matches.map((m) => (m.id === "2" ? { ...m, status: "final" } : m)),
      live: ["1"],
    };
    const startable = (field: number | null) =>
      cards(helperView(oneFieldLive, field))
        .filter((c) => c.canStart)
        .map((c) => c.match.id);
    expect(startable(1)).toEqual([]);
    expect(startable(2)).toEqual(["4", "6", "8"]);
    expect(startable(null)).toEqual(["4", "6"]);
  });
});

describe("the field in the address", () => {
  it("reads a field number and ignores anything else", () => {
    expect(fieldOf("?field=2")).toBe(2);
    expect(fieldOf("?lang=en&field=12")).toBe(12);
    for (const search of ["", "?field=", "?field=0", "?field=-1", "?field=1x", "?field=2.5"]) {
      expect({ search, field: fieldOf(search) }).toEqual({ search, field: null });
    }
  });

  it("builds a link that opens one field", () => {
    const origin = "https://turnierwand.example";
    expect(helperLinkUrl({ origin, token: "abc", field: 2 })).toBe(`${origin}/h/abc?field=2`);
    expect(helperLinkUrl({ origin, token: "abc", field: null })).toBe(`${origin}/h/abc`);
  });
});

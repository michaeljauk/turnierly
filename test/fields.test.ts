import { describe, expect, it } from "vitest";
import { fieldFree, fieldNounOf, hasSeveralFields, planFields } from "../public/js/fields.js";

/** The rules of the playing areas that every page shares. */

describe("word of a snapshot", () => {
  it("is the word the tournament chose", () => {
    for (const fieldNoun of ["field", "table", "court"]) {
      expect(fieldNounOf({ tournament: { fieldNoun } })).toBe(fieldNoun);
    }
  });

  it("is field for a snapshot of an older server, which has no word", () => {
    expect(fieldNounOf({ tournament: {} })).toBe("field");
    expect(fieldNounOf({})).toBe("field");
    expect(fieldNounOf(null)).toBe("field");
  });

  it("is field for a word this page does not know", () => {
    expect(fieldNounOf({ tournament: { fieldNoun: "hall" } })).toBe("field");
  });
});

describe("several fields", () => {
  it("is true only when the matches use more than one field", () => {
    expect(hasSeveralFields([{ field: 1 }, { field: 1 }])).toBe(false);
    expect(hasSeveralFields([{ field: 1 }, { field: 2 }])).toBe(true);
    expect(hasSeveralFields([])).toBe(false);
  });
});

describe("fields of the plan", () => {
  it("lists every field that has a match, once and in order", () => {
    expect(
      planFields({ matches: [{ field: 3 }, { field: 1 }, { field: 3 }, { field: 2 }] }),
    ).toEqual([1, 2, 3]);
    expect(planFields({ matches: [] })).toEqual([]);
  });
});

describe("a free field", () => {
  const matches = [
    { field: 1, status: "live" },
    { field: 1, status: "scheduled" },
    { field: 2, status: "final" },
    { field: 2, status: "scheduled" },
  ];

  it("is a field where no match is running", () => {
    expect(fieldFree(matches, 2)).toBe(true);
    expect(fieldFree(matches, 3)).toBe(true);
  });

  it("is not a field with a running match", () => {
    expect(fieldFree(matches, 1)).toBe(false);
  });
});

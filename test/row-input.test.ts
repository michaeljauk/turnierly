import { describe, expect, it } from "vitest";
import { keepRowInput, resultKey } from "../public/js/detail/row-input.js";

const match = {
  status: "live",
  score: { home: 1, away: 0 },
  penalties: null,
  home: { kind: "team", teamId: "t1" },
  away: { kind: "team", teamId: "t2" },
};

const typedHome = { key: "k", typed: { "s-home": "3" }, focus: "s-home", caret: 1 };
const focusOnly = { key: "k", typed: {}, focus: "s-away", caret: null };

describe("resultKey", () => {
  it("is equal for equal matches and differs when the score, the status or a team changes", () => {
    expect(resultKey({ ...match })).toBe(resultKey(match));
    expect(resultKey({ ...match, score: { home: 1, away: 1 } })).not.toBe(resultKey(match));
    expect(resultKey({ ...match, status: "final" })).not.toBe(resultKey(match));
    expect(resultKey({ ...match, away: { kind: "team", teamId: "t3" } })).not.toBe(
      resultKey(match),
    );
    expect(resultKey({ ...match, penalties: { home: 1, away: 0 } })).not.toBe(resultKey(match));
  });
});

describe("keepRowInput", () => {
  it("carries typed values, focus and caret into a match that did not change", () => {
    expect(keepRowInput({ before: typedHome, freshKey: "k" })).toEqual({
      typed: { "s-home": "3" },
      focus: "s-home",
      caret: 1,
      dropped: false,
    });
  });

  it("drops typed values of a changed match, keeps the focus and reports the drop", () => {
    expect(keepRowInput({ before: typedHome, freshKey: "other" })).toEqual({
      typed: {},
      focus: "s-home",
      caret: 1,
      dropped: true,
    });
  });

  it("reports no drop for a changed match when nothing was typed", () => {
    expect(keepRowInput({ before: focusOnly, freshKey: "other" })).toEqual({
      typed: {},
      focus: "s-away",
      caret: null,
      dropped: false,
    });
  });

  it("drops everything when the match has no row any more, and reports typed values", () => {
    expect(keepRowInput({ before: typedHome, freshKey: null })).toEqual({
      typed: {},
      focus: null,
      caret: null,
      dropped: true,
    });
    expect(keepRowInput({ before: focusOnly, freshKey: null }).dropped).toBe(false);
  });
});

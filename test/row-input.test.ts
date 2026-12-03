import { describe, expect, it } from "vitest";
import { keepRowInput, lostInputNotice, resultKey } from "../public/js/detail/row-input.js";

const match = {
  status: "live",
  score: { home: 1, away: 0 },
  penalties: null,
  home: { kind: "team", teamId: "t1" },
  away: { kind: "team", teamId: "t2" },
};

const typedHome = { key: "k", typed: { "s-home": "3" }, focus: "s-home" };
const focusOnly = { key: "k", typed: {}, focus: "s-away" };
const shows = (key: string, values: Record<string, string>) => ({ key, values });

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
  it("carries typed values and focus into a match that did not change", () => {
    expect(keepRowInput({ before: typedHome, fresh: shows("k", { "s-home": "0" }) })).toEqual({
      typed: { "s-home": "3" },
      focus: "s-home",
      dropped: false,
    });
  });

  it("drops typed values of a changed match, keeps the focus and reports the drop", () => {
    expect(keepRowInput({ before: typedHome, fresh: shows("other", { "s-home": "2" }) })).toEqual({
      typed: {},
      focus: "s-home",
      dropped: true,
    });
  });

  it("reports no drop when the changed match already shows what was typed", () => {
    expect(keepRowInput({ before: typedHome, fresh: shows("other", { "s-home": "3" }) })).toEqual({
      typed: {},
      focus: "s-home",
      dropped: false,
    });
  });

  it("reports a drop when the field of a typed value is gone, also in an unchanged match", () => {
    const penalty = { key: "k", typed: { "p-home": "4" }, focus: null };
    expect(keepRowInput({ before: penalty, fresh: shows("k", { "s-home": "1" }) }).dropped).toBe(
      true,
    );
    expect(keepRowInput({ before: penalty, fresh: shows("k", { "p-home": "0" }) }).dropped).toBe(
      false,
    );
  });

  it("reports no drop for a changed match when nothing was typed", () => {
    expect(keepRowInput({ before: focusOnly, fresh: shows("other", {}) })).toEqual({
      typed: {},
      focus: "s-away",
      dropped: false,
    });
  });

  it("drops everything when the match has no row any more, and reports typed values", () => {
    expect(keepRowInput({ before: typedHome, fresh: null })).toEqual({
      typed: {},
      focus: null,
      dropped: true,
    });
    expect(keepRowInput({ before: focusOnly, fresh: null }).dropped).toBe(false);
  });
});

describe("lostInputNotice", () => {
  const texts = { one: "Match {numbers} changed.", many: "Matches {numbers} changed." };

  it("uses the singular text for one match", () => {
    expect(lostInputNotice({ numbers: [3], locale: "en", texts })).toBe("Match 3 changed.");
  });

  it("uses the plural text and a list in the page language for several matches", () => {
    expect(lostInputNotice({ numbers: [3, 5], locale: "en", texts })).toBe(
      "Matches 3 and 5 changed.",
    );
    expect(lostInputNotice({ numbers: [3, 4, 5], locale: "de", texts })).toBe(
      "Matches 3, 4 und 5 changed.",
    );
  });
});

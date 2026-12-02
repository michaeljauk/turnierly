import { describe, expect, it } from "vitest";
import { fieldFree } from "../public/js/field-free.js";

/** One field plays one match at a time: only a field without a running match is free. */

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

import { describe, expect, it } from "vitest";
import { FakeNode } from "./helpers/fake-dom";

const field = (type: string) => {
  const input = new FakeNode("input");
  input.setAttribute("type", type);
  return input;
};

describe("a fake number input", () => {
  it("reads no caret and refuses to set one, as a browser does", () => {
    const number = field("number");
    expect(number.selectionStart).toBeNull();
    expect(() => {
      number.selectionStart = 1;
    }).toThrow("InvalidStateError");
    expect(() => number.setSelectionRange(1, 1)).toThrow("InvalidStateError");
  });

  it("keeps a caret on a text input", () => {
    const text = field("text");
    text.selectionStart = 2;
    expect(text.selectionStart).toBe(2);
  });
});

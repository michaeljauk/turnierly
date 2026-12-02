import { describe, expect, it } from "vitest";
import { leave, onLeave } from "../public/js/page.js";
import { createToaster } from "../public/js/toast-action.js";

/** The toast on screen, with a clock the test drives. */
function screenWith(register: (fn: () => void) => void = onLeave) {
  const shown: string[] = [];
  const timers = new Map<number, () => void>();
  let next = 1;
  const toast = createToaster({
    show: ({ text }: { text: string }) => shown.push(text),
    clear: () => shown.splice(0),
    startTimer: (fn) => {
      timers.set(next, fn);
      return next++;
    },
    stopTimer: (timer) => void timers.delete(timer),
    onLeave: register,
  });
  return { toast, shown, timers };
}

describe("a toast and a page change without reload", () => {
  it("closes the toast, and its timer, when nav.js leaves the page", () => {
    const screen = screenWith();
    screen.toast({ text: "FC Nordhang -> FC Nordberg" });
    expect(screen.shown).toEqual(["FC Nordhang -> FC Nordberg"]);
    leave();
    expect(screen.shown).toEqual([]);
    expect(screen.timers.size).toBe(0);
  });

  it("arms again for the toast of the next page, and registers once per page", () => {
    let registered = 0;
    const screen = screenWith((fn) => {
      registered += 1;
      onLeave(fn);
    });
    screen.toast({ text: "one" });
    screen.toast({ text: "two" });
    expect(registered).toBe(1);
    expect(screen.shown).toEqual(["two"]);
    leave();
    screen.toast({ text: "next page" });
    expect(registered).toBe(2);
    leave();
    expect(screen.shown).toEqual([]);
  });

  it("replaces a toast and closes it after the reading time", () => {
    const screen = screenWith();
    screen.toast({ text: "one" });
    screen.toast({ text: "two" });
    expect(screen.timers.size).toBe(1);
    [...screen.timers.values()][0]!();
    expect(screen.shown).toEqual([]);
    leave();
  });
});

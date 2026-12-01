import { describe, expect, it } from "vitest";
import { cleanTeamName, sameTeamName } from "../public/js/team-name.js";

const NBSP = " ";
const ZERO_WIDTH_SPACE = "​";

describe("team name rule", () => {
  it.each([
    ["a double space", "FC  Example"],
    ["a no-break space", `FC${NBSP}Example`],
    ["a no-break space and a plain space", `FC ${NBSP}Example`],
    ["a zero-width space", `FC Exam${ZERO_WIDTH_SPACE}ple`],
    ["fullwidth letters", "ＦＣ Example"],
    ["another case", "fc EXAMPLE"],
    ["outer spaces", "  FC Example  "],
    ["outer no-break spaces", `${NBSP}FC Example${NBSP}`],
    ["a tab", "FC\tExample"],
  ])("reads %s as the same team", (_what, other) => {
    expect(sameTeamName("FC Example", other)).toBe(true);
  });

  it("reads a combining accent and the composed letter as the same team", () => {
    expect(sameTeamName("Café Kicker", "Café Kicker")).toBe(true);
  });

  it.each([
    ["another word", "FC Examples"],
    ["a missing space", "FCExample"],
    ["an accent more", "FC Exámple"],
  ])("keeps %s a different team", (_what, other) => {
    expect(sameTeamName("FC Example", other)).toBe(false);
  });

  it("stores the visible letters as typed", () => {
    expect(cleanTeamName(`  ＦＣ${NBSP} ${NBSP}Café${ZERO_WIDTH_SPACE}  `)).toBe("ＦＣ Café");
  });
});

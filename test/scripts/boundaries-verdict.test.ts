import { describe, expect, it } from "vitest";
import { classifyBoundaries } from "../../scripts/boundaries-verdict.ts";

const report = (error: number, violations: unknown[] = []) =>
  JSON.stringify({ summary: { error, violations } });
const violation = (rule: string, from: string, to: string) => ({ rule: { name: rule }, from, to });

describe("classifyBoundaries", () => {
  it("is clean for a report without errors and exit code 0", () => {
    expect(classifyBoundaries(report(0), 0)).toEqual({ verdict: "clean", lines: [] });
  });

  it("lists rule violations", () => {
    const result = classifyBoundaries(
      report(1, [violation("core-is-pure", "src/core/a.ts", "src/routes/b.ts")]),
      1,
    );
    expect(result).toEqual({
      verdict: "violations",
      lines: ["core-is-pure: src/core/a.ts -> src/routes/b.ts"],
    });
  });

  it("reports violations also when the exit code wrapped around to 0", () => {
    expect(classifyBoundaries(report(256), 0).verdict).toBe("violations");
  });

  it.each([
    ["an empty report", "", 1],
    ["a stack trace instead of JSON", "TypeError: Cannot read properties of undefined", 1],
    ["JSON without a summary", "{}", 1],
    ["a summary without an error count", JSON.stringify({ summary: {} }), 1],
    ["JSON that is not an object", "null", 1],
    ["a clean report with a failing exit code", report(0), 1],
  ])("is broken for %s", (_name, text, exitCode) => {
    expect(classifyBoundaries(text, exitCode).verdict).toBe("broken");
  });
});

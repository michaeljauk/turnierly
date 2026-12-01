import { describe, expect, it } from "vitest";
import { BUDGET_SECONDS, buildDurationReport } from "../../scripts/ci-duration-report.ts";

const NOW = new Date("2026-12-01T12:00:00Z");
const secondsBefore = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

const thisRun = (seconds: number) => ({ run_started_at: secondsBefore(seconds) });
const prRun = (seconds: number, overrides: Record<string, unknown> = {}) => ({
  event: "pull_request",
  conclusion: "success",
  run_started_at: secondsBefore(seconds + 100),
  updated_at: secondsBefore(100),
  ...overrides,
});
const build = (current: unknown, runs: unknown) =>
  buildDurationReport({ thisRun: current, recentRuns: runs, now: NOW });
const summaryText = (report: { summary: string[] }) => report.summary.join("\n");

describe("buildDurationReport", () => {
  it("reports both numbers and raises no warning under the budget", () => {
    const report = build(thisRun(60), { workflow_runs: [prRun(50), prRun(70)] });
    expect(summaryText(report)).toContain("| This run (until this job) | 1 min 0 s |");
    expect(summaryText(report)).toContain(
      "| Median of 2 successful pull_request runs of the CI workflow | 1 min 0 s |",
    );
    expect(report.warnings).toEqual([]);
  });

  it("warns when this run is over the budget", () => {
    const report = build(thisRun(BUDGET_SECONDS + 1), { workflow_runs: [prRun(60)] });
    expect(report.warnings).toEqual([expect.stringContaining("This run took 5 min 1 s")]);
  });

  it("warns when the median is over the budget", () => {
    const report = build(thisRun(60), { workflow_runs: [prRun(400), prRun(500), prRun(10)] });
    expect(report.warnings).toEqual([expect.stringContaining("The median run takes 6 min 40 s")]);
  });

  it("uses successful pull_request runs only", () => {
    const report = build(thisRun(60), {
      workflow_runs: [
        prRun(40),
        prRun(9999, { event: "push" }),
        prRun(9999, { conclusion: "failure" }),
        prRun(9999, { conclusion: null }),
      ],
    });
    expect(summaryText(report)).toContain("Median of 1 successful pull_request runs");
    expect(report.warnings).toEqual([]);
  });

  it("skips runs without valid timestamps and says so", () => {
    const report = build(thisRun(60), {
      workflow_runs: [
        prRun(40),
        prRun(0, { run_started_at: undefined }),
        prRun(0, { updated_at: "not a date" }),
        prRun(0, { updated_at: 12 }),
      ],
    });
    expect(summaryText(report)).not.toContain("NaN");
    expect(summaryText(report)).toContain(
      "Median of 1 successful pull_request runs of the CI workflow (3 skipped: no valid timestamps) | 0 min 40 s",
    );
  });

  it("warns when runs exist but none is valid", () => {
    const report = build(thisRun(60), {
      workflow_runs: [prRun(0, { run_started_at: undefined })],
    });
    expect(summaryText(report)).toContain("| no valid runs |");
    expect(summaryText(report)).not.toContain("NaN");
    expect(report.warnings).toEqual(["No recent run has valid timestamps."]);
  });

  it("turns an API error body into a warning", () => {
    const report = build({ message: "Not Found" }, { message: "API rate limit exceeded" });
    expect(summaryText(report)).toContain("| This run (until this job) | no data |");
    expect(summaryText(report)).toContain("| no valid runs |");
    expect(report.warnings).toEqual([
      "The start time of this run is unavailable.",
      "The history of recent runs is unavailable.",
    ]);
  });

  it.each([undefined, null, "", [], 7])("survives the input %j", (input) => {
    const report = build(input, input);
    expect(summaryText(report)).not.toContain("NaN");
    expect(report.warnings).toHaveLength(2);
  });

  it("handles an empty run list as no data without a warning about the API", () => {
    const report = build(thisRun(60), { workflow_runs: [] });
    expect(summaryText(report)).toContain("| no valid runs |");
    expect(report.warnings).toEqual([]);
  });

  it("ignores a run list that holds no objects", () => {
    const report = build(thisRun(60), { workflow_runs: [null, 3, "x", [], prRun(40)] });
    expect(summaryText(report)).toContain("Median of 1 successful pull_request runs");
  });

  it("averages the two middle values of an even sample", () => {
    const report = build(thisRun(60), {
      workflow_runs: [prRun(10), prRun(20), prRun(30), prRun(100)],
    });
    expect(summaryText(report)).toContain("| 0 min 25 s |");
  });
});

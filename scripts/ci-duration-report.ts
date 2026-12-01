// Decision logic of the CI duration check. Pure: input JSON and a clock in, report lines out.

// Assumption, not a measurement: the median CI run of a pull request stays under 5 minutes.
export const BUDGET_SECONDS = 5 * 60;

export interface DurationReport {
  summary: string[];
  warnings: string[];
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

/** Whole seconds between two timestamps, or undefined if either one is missing or invalid. */
function secondsBetween(start: unknown, end: unknown): number | undefined {
  if (typeof start !== "string" || typeof end !== "string") return undefined;
  const seconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

function formatSeconds(seconds: number): string {
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

/** The runs a pull request budget applies to: successful `pull_request` runs. */
function pullRequestRuns(recentRuns: unknown): Json[] | undefined {
  const runs = asRecord(recentRuns)?.workflow_runs;
  if (!Array.isArray(runs)) return undefined;
  return runs
    .map(asRecord)
    .filter((run): run is Json => run?.event === "pull_request" && run.conclusion === "success");
}

export function buildDurationReport(input: {
  thisRun: unknown;
  recentRuns: unknown;
  now: Date;
}): DurationReport {
  const warnings: string[] = [];

  const thisRunSeconds = secondsBetween(
    asRecord(input.thisRun)?.run_started_at,
    input.now.toISOString(),
  );
  if (thisRunSeconds === undefined) warnings.push("The start time of this run is unavailable.");

  const runs = pullRequestRuns(input.recentRuns);
  if (runs === undefined) warnings.push("The history of recent runs is unavailable.");
  const sample = (runs ?? [])
    .map((run) => secondsBetween(run.run_started_at, run.updated_at))
    .filter((seconds) => seconds !== undefined);
  if (runs !== undefined && runs.length > 0 && sample.length === 0) {
    warnings.push("No recent run has valid timestamps.");
  }
  const medianSeconds = sample.length > 0 ? median(sample) : undefined;
  const skipped = (runs ?? []).length - sample.length;

  const medianLabel =
    sample.length > 0
      ? `Median of ${sample.length} successful pull_request runs of the CI workflow` +
        (skipped > 0 ? ` (${skipped} skipped: no valid timestamps)` : "")
      : "Median of successful pull_request runs of the CI workflow";
  const rows = [
    `| This run (until this job) | ${thisRunSeconds === undefined ? "no data" : formatSeconds(thisRunSeconds)} |`,
    `| ${medianLabel} | ${medianSeconds === undefined ? "no valid runs" : formatSeconds(medianSeconds)} |`,
    `| Budget for the median | ${formatSeconds(BUDGET_SECONDS)} |`,
  ];

  const budget = formatSeconds(BUDGET_SECONDS);
  if (thisRunSeconds !== undefined && thisRunSeconds > BUDGET_SECONDS) {
    warnings.push(`This run took ${formatSeconds(thisRunSeconds)}, over the budget of ${budget}.`);
  }
  if (medianSeconds !== undefined && medianSeconds > BUDGET_SECONDS) {
    warnings.push(
      `The median run takes ${formatSeconds(medianSeconds)}, over the budget of ${budget}.`,
    );
  }

  return {
    summary: ["### CI duration", "", "| Measure | Wall time |", "| --- | --- |", ...rows, ""],
    warnings,
  };
}

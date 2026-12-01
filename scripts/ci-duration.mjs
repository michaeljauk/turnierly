// Reports the wall time of this CI run and the median of recent successful runs against the
// CI duration budget. It warns and never fails the run.
//
// Usage: node scripts/ci-duration.mjs <this-run.json> <recent-runs.json>
//   this-run.json     GET /repos/{repo}/actions/runs/{run_id}/attempts/{attempt}
//   recent-runs.json  GET /repos/{repo}/actions/workflows/ci.yml/runs?status=success
import { appendFileSync, readFileSync } from "node:fs";

// Assumption, not a measurement: the median CI run of a pull request stays under 5 minutes.
const BUDGET_SECONDS = 5 * 60;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function secondsBetween(start, end) {
  return Math.round((Date.parse(end) - Date.parse(start)) / 1000);
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function formatSeconds(seconds) {
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

const [thisRunPath, recentRunsPath] = process.argv.slice(2);
if (!thisRunPath || !recentRunsPath) {
  console.error("usage: node scripts/ci-duration.mjs <this-run.json> <recent-runs.json>");
  process.exit(2);
}

const thisRun = readJson(thisRunPath);
const recentRuns = readJson(recentRunsPath).workflow_runs;
const thisRunSeconds = secondsBetween(thisRun.run_started_at, new Date().toISOString());
const recentSeconds = recentRuns.map((run) => secondsBetween(run.run_started_at, run.updated_at));
const medianSeconds = recentSeconds.length > 0 ? median(recentSeconds) : undefined;

const rows = [
  `| This run (until this job) | ${formatSeconds(thisRunSeconds)} |`,
  medianSeconds === undefined
    ? "| Median of recent successful runs | no data |"
    : `| Median of last ${recentSeconds.length} successful runs | ${formatSeconds(medianSeconds)} |`,
  `| Budget for the median | ${formatSeconds(BUDGET_SECONDS)} |`,
];
const summary = ["### CI duration", "", "| Measure | Wall time |", "| --- | --- |", ...rows, ""];

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
} else {
  console.log(summary.join("\n"));
}

if (thisRunSeconds > BUDGET_SECONDS) {
  console.log(
    `::warning title=CI duration::This run took ${formatSeconds(thisRunSeconds)}, over the budget of ${formatSeconds(BUDGET_SECONDS)}.`,
  );
}
if (medianSeconds !== undefined && medianSeconds > BUDGET_SECONDS) {
  console.log(
    `::warning title=CI duration::The median run takes ${formatSeconds(medianSeconds)}, over the budget of ${formatSeconds(BUDGET_SECONDS)}.`,
  );
}

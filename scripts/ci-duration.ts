// Reports the wall time of this CI run and the median of recent pull request runs against the
// CI duration budget. It warns and never fails the run, except for a usage error.
//
// Usage: node scripts/ci-duration.ts <this-run.json> <recent-runs.json>
//   this-run.json     GET /repos/{repo}/actions/runs/{run_id}/attempts/{attempt}
//   recent-runs.json  GET /repos/{repo}/actions/workflows/ci.yml/runs?event=pull_request&status=success
import { appendFileSync, readFileSync } from "node:fs";
import { buildDurationReport } from "./ci-duration-report.ts";

const WARNING_TITLE = "::warning title=CI duration::";

/** The parsed file, or undefined if it is missing, empty or not JSON. */
function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

const [thisRunPath, recentRunsPath] = process.argv.slice(2);
if (!thisRunPath || !recentRunsPath) {
  console.error("usage: node scripts/ci-duration.ts <this-run.json> <recent-runs.json>");
  process.exit(2);
}

try {
  const report = buildDurationReport({
    thisRun: readJson(thisRunPath),
    recentRuns: readJson(recentRunsPath),
    now: new Date(),
  });
  const summary = `${report.summary.join("\n")}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else console.log(summary);
  for (const warning of report.warnings) console.log(`${WARNING_TITLE}${warning}`);
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.log(`${WARNING_TITLE}The duration check failed: ${reason.split("\n")[0]}`);
}

// Runs after `pnpm boundaries --output-type json`. Prints the violations and exits with the
// verdict: 0 clean, 10 rule violations, 2 broken check, 64 usage error.
//
// Node exits with 1 on an uncaught error, so 1 means "crashed" to the caller, not "violations".
// The workflow in .github/workflows/ci.yml reads the code 10; keep both in step.
//
// Usage: node scripts/boundaries-gate.ts <report.json> <depcruise-exit-code>
import { readFileSync } from "node:fs";
import { classifyBoundaries, type BoundariesVerdict } from "./boundaries-verdict.ts";

const VIOLATIONS_EXIT_CODE = 10;
const USAGE_EXIT_CODE = 64;
const EXIT_CODES: Record<BoundariesVerdict, number> = {
  clean: 0,
  violations: VIOLATIONS_EXIT_CODE,
  broken: 2,
};

const [reportPath, exitCodeText] = process.argv.slice(2);
if (!reportPath || exitCodeText === undefined || !/^\d+$/.test(exitCodeText)) {
  console.error("usage: node scripts/boundaries-gate.ts <report.json> <depcruise-exit-code>");
  process.exit(USAGE_EXIT_CODE);
}

let reportText = "";
try {
  reportText = readFileSync(reportPath, "utf8");
} catch {
  // A missing report is a broken check, which the verdict reports.
}
const { verdict, lines } = classifyBoundaries(reportText, Number(exitCodeText));
for (const line of lines) console.log(line);
process.exit(EXIT_CODES[verdict]);

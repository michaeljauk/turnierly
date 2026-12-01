// Runs after `pnpm boundaries --output-type json`. Prints the violations and exits with the
// verdict: 0 clean, 1 rule violations, 2 broken check.
//
// Usage: node scripts/boundaries-gate.ts <report.json> <depcruise-exit-code>
import { readFileSync } from "node:fs";
import { classifyBoundaries, type BoundariesVerdict } from "./boundaries-verdict.ts";

const EXIT_CODES: Record<BoundariesVerdict, number> = { clean: 0, violations: 1, broken: 2 };

const [reportPath, exitCodeText] = process.argv.slice(2);
if (!reportPath || exitCodeText === undefined || !/^\d+$/.test(exitCodeText)) {
  console.error("usage: node scripts/boundaries-gate.ts <report.json> <depcruise-exit-code>");
  process.exit(64);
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

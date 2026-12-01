// Tells a module boundary rule violation from a broken check. Pure: the JSON report of
// `depcruise --output-type json` and the exit code in, a verdict and the lines to print out.
//
// A crash (config error, parse error) prints no report. A violation always appears in the
// report's `summary.error` count, so the report decides, not the exit code alone.

export type BoundariesVerdict = "clean" | "violations" | "broken";

export interface BoundariesResult {
  verdict: BoundariesVerdict;
  lines: string[];
}

interface Violation {
  from: string;
  to: string;
  rule: { name: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isViolation(value: unknown): value is Violation {
  return (
    isRecord(value) &&
    typeof value.from === "string" &&
    typeof value.to === "string" &&
    isRecord(value.rule) &&
    typeof value.rule.name === "string"
  );
}

export function classifyBoundaries(reportText: string, exitCode: number): BoundariesResult {
  let summary: unknown;
  try {
    summary = (JSON.parse(reportText) as { summary?: unknown }).summary;
  } catch {
    summary = undefined;
  }
  if (!isRecord(summary) || typeof summary.error !== "number") {
    return {
      verdict: "broken",
      lines: [`depcruise exited with ${exitCode} and wrote no readable report.`],
    };
  }
  if (summary.error > 0) {
    const violations = Array.isArray(summary.violations)
      ? summary.violations.filter(isViolation)
      : [];
    return {
      verdict: "violations",
      lines: violations.map((v) => `${v.rule.name}: ${v.from} -> ${v.to}`),
    };
  }
  if (exitCode !== 0) {
    return {
      verdict: "broken",
      lines: [`depcruise exited with ${exitCode} although its report holds no violation.`],
    };
  }
  return { verdict: "clean", lines: [] };
}

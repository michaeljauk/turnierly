import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const GATE = "scripts/boundaries-gate.ts";
const DURATION = "scripts/ci-duration.ts";
const WORKDIR = mkdtempSync(join(tmpdir(), "script-exit-codes-"));

afterAll(() => rmSync(WORKDIR, { recursive: true, force: true }));

function fileWith(name: string, content: string): string {
  const path = join(WORKDIR, name);
  writeFileSync(path, content);
  return path;
}

function run(script: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("scripts/boundaries-gate.ts exit codes", () => {
  const clean = fileWith("clean.json", JSON.stringify({ summary: { error: 0, violations: [] } }));
  const violating = fileWith(
    "violations.json",
    JSON.stringify({
      summary: {
        error: 1,
        violations: [{ rule: { name: "core-is-pure" }, from: "src/a.ts", to: "src/b.ts" }],
      },
    }),
  );

  it("exits 0 for a clean report", () => {
    expect(run(GATE, [clean, "0"]).code).toBe(0);
  });

  it("exits 10 for violations and prints them", () => {
    const result = run(GATE, [violating, "1"]);
    expect(result.code).toBe(10);
    expect(result.stdout).toContain("core-is-pure: src/a.ts -> src/b.ts");
  });

  it("exits 2 for a report that cannot be read", () => {
    expect(run(GATE, [join(WORKDIR, "missing.json"), "1"]).code).toBe(2);
  });

  it("exits 2 for a report that is not JSON", () => {
    expect(run(GATE, [fileWith("stack.json", "TypeError: boom"), "1"]).code).toBe(2);
  });

  it.each([[[]], [["only-a-path"]], [[clean, "not-a-number"]]])(
    "exits 64 for the arguments %j",
    (args) => {
      expect(run(GATE, args).code).toBe(64);
    },
  );

  it("exits 1, which the workflow treats as broken, when the script crashes", () => {
    // Without its sibling module the copy fails to import, as a runtime error would.
    const orphan = join(WORKDIR, "boundaries-gate.ts");
    copyFileSync(GATE, orphan);
    const result = run(orphan, [clean, "0"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("ERR_MODULE_NOT_FOUND");
  });
});

describe("scripts/ci-duration.ts exit codes", () => {
  it("exits 2 without arguments", () => {
    expect(run(DURATION, []).code).toBe(2);
  });

  it("exits 0 and warns when both files are unreadable", () => {
    const result = run(DURATION, [join(WORKDIR, "a.json"), join(WORKDIR, "b.json")]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("::warning title=CI duration::The start time of this run");
    expect(result.stdout).toContain("::warning title=CI duration::The history of recent runs");
  });

  it("exits 0 for an error body", () => {
    const body = fileWith("error.json", '{"message":"Not Found"}');
    expect(run(DURATION, [body, body]).code).toBe(0);
  });
});

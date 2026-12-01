#!/usr/bin/env node
// Deploy preflight (scripts/deploy.sh). Reads the wrangler config that the deploy uses, refuses a
// config without the asset binding, and prints the asset version (a content hash of `public/`)
// on stdout. It never prints a value from the config file.
//
// Usage: node scripts/deploy-prep.mjs [wrangler args ...]   (reads -c/--config and -e/--env)

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { assetVersion, configFormatProblem, configProblems, parseJsonc } from "./deploy-checks.mjs";

const args = process.argv.slice(2);
const valueOf = (short, long) => {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === short || a === long) return args[i + 1];
    if (a.startsWith(`${long}=`)) return a.slice(long.length + 1);
  }
  return undefined;
};
const configFile = valueOf("-c", "--config") ?? "wrangler.jsonc";
const env = valueOf("-e", "--env");

const formatProblem = configFormatProblem(configFile);
if (formatProblem) {
  console.error(`deploy: ${formatProblem}`);
  process.exit(1);
}

let config;
try {
  config = parseJsonc(readFileSync(configFile, "utf8"));
} catch (error) {
  console.error(
    `deploy: cannot read ${configFile} as JSONC (${error instanceof Error ? error.name : "error"}).`,
  );
  process.exit(1);
}
const problems = configProblems(config, env);
if (problems.length > 0) {
  console.error(`deploy: ${configFile} does not fit this version of turnierwand:`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    '  Set "assets": { "directory": "./public", "binding": "ASSETS" } (see README, Deploy).',
  );
  process.exit(1);
}

/**
 * The files the asset layer serves under /v/: everything under public/ except type declarations
 * (public/.assetsignore keeps them out of the upload) and dotfiles (no /v/ address names one).
 */
function listFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(path));
    else if (entry.isFile() && !entry.name.startsWith(".") && !entry.name.endsWith(".d.ts")) {
      found.push(path);
    }
  }
  return found;
}
const files = listFiles("public").map((path) => ({
  path: relative("public", path).split(sep).join("/"),
  bytes: new Uint8Array(readFileSync(path)),
}));
console.log(await assetVersion(files));

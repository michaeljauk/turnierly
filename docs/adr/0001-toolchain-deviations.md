# ADR 0001: Toolchain deviations (oxfmt, TypeScript 7)

- Status: proposed
- Date: 2026-12-01
- Decider: the maintainer (Michael Jauk)

## Context

The maintainer's default toolchain for TypeScript projects differs from this repository in two
places:

1. **Formatter.** The default is Prettier. The repository uses oxfmt 0.80.0. The default rejects
   oxfmt while it is 0.x: minor releases can change the output, and oxfmt runs no Prettier plugins.
   The default says to re-check at oxfmt 1.0.
2. **TypeScript package.** The default installs the TypeScript 6 package as `typescript` and the
   TypeScript 7 compiler next to it, because tools that load TypeScript as a library need the
   TypeScript 6 API. The repository installs `typescript` 7.0.2 directly. TypeScript 7.0 ships the
   `tsc` binary but no library API. The API is planned for TypeScript 7.1.

A deviation from the default needs a record with its reason. This is that record.

## Measurements

As of 2026-12-01, `main` was at 256b08f. All numbers come from that commit, unless a line says otherwise.

Formatter:

| Measure                                                                      | oxfmt 0.80.0          | Prettier 3.10.1                         |
| ---------------------------------------------------------------------------- | --------------------- | --------------------------------------- |
| `--check` over the repository, median of 10 runs on one local arm64 machine  | 156 ms (96 to 437 ms) | 2020 ms (1713 to 2377 ms)               |
| Files that would change after a switch (`printWidth: 100`, same ignore list) | 0                     | 4 files, 4 lines added, 9 lines removed |

- The 4 files are `CONTRIBUTING.md`, `docs/api.md`, `src/room/commands.ts` and
  `src/room/snapshot.ts`. In the two TypeScript files, Prettier puts short union types on one line.
  In the two Markdown files, Prettier removes the list indent from a line that continues inline
  code. The rendered Markdown does not change, but the source is harder to read.
- On 2026-12-01, on the heads of the then open pull requests #11, #12 and #13, Prettier flags the same 4 files and no
  other file. The new code in those pull requests already matches Prettier.
- On the same date, `docs/api.md` was also changed by #11 and #12, so a reformat of it could conflict with them.
- The Dependabot update from oxfmt 0.75.0 to 0.80.0 (five minor releases, 2026-11-30) changed no
  formatted file.
- In CI, the `pnpm format:check` step takes 0 s at the median of 21 successful runs.

TypeScript:

- `pnpm typecheck` runs the TypeScript 7 `tsc`. In CI it takes 1 s at the median of 21 runs.
- One tool loads TypeScript as a library: dependency-cruiser, which runs `pnpm boundaries`.
  dependency-cruiser 18.9.0 supports TypeScript below 7.0 or from 7.1, not 7.0. `pnpm-workspace.yaml`
  gives dependency-cruiser its own TypeScript 6.0.3 through `packageExtensions`. The root
  `typescript` stays 7.0.2.
- commitlint lists TypeScript as an optional peer. It needs it only for a TypeScript config file;
  `commitlint.config.js` is JavaScript.
- No other package in `pnpm-lock.yaml` declares TypeScript as a dependency or peer. Vitest,
  wrangler and oxlint with `oxlint-tsgolint` ran without the TypeScript API before this record.

## Options

Formatter:

- **A. Keep oxfmt.** No change. Checks stay about 13 times faster. The risk is output churn in a
  0.x minor release.
- **B. Switch to Prettier.** Matches the default. Costs one reformat commit (4 files) and one
  `.prettierrc.json`. Adds about 2 s to every pre-commit hook and CI run.

TypeScript:

- **C. Keep `typescript` 7.0.2** and give each tool that needs the API its own TypeScript 6 through
  `packageExtensions`. Today this is one tool.
- **D. Use the default layout**: `typescript` as `npm:@typescript/typescript6` and the TypeScript 7
  compiler as `@typescript/native`. Every tool finds TypeScript 6. `pnpm typecheck` must call the
  TypeScript 7 binary explicitly.

## Decision

Recommendation: **A** and **C**. The maintainer decides; until then this record stays proposed.

- **A.** The reasons for the default do not apply here. The repository needs no Prettier plugin and
  formats no file type that oxfmt cannot read. The exact version pin and the Dependabot pull request
  catch output churn: `pnpm format:check` fails in the update pull request, before the change
  reaches `main`. Five minor releases changed nothing so far. A switch is cheap (4 files), so this
  decision is easy to reverse.
- **C.** One tool needs the API, and one `packageExtensions` entry covers it. Option D changes how
  every tool resolves `typescript` to serve that one tool.

If the maintainer chooses B, the switch is a separate pull request after the pull requests that were open on 2026-12-01 (#11, #12 and #13) merge.
It adds Prettier, removes oxfmt, reformats the 4 files and changes `format` and `format:check` in
`package.json`.

## Consequences

- The repository keeps two documented deviations from the default toolchain.
- `pnpm-workspace.yaml` carries a `packageExtensions` entry that must go when the trigger below
  fires.
- A contributor who knows Prettier gets output that differs from Prettier in a few places, as
  listed above.

## Re-check triggers

Re-open this record when one of these happens:

- oxfmt releases 1.0.
- The repository needs a Prettier plugin or a file type that oxfmt does not format.
- An oxfmt update changes the formatting of more than 10 files, or changes code behavior.
- TypeScript 7.1 ships its API. Then remove the `packageExtensions` entry and run `pnpm boundaries`
  against the root TypeScript.
- A new TypeScript 6.0 release appears. The exact pin `typescript@6.0.3` in `pnpm-workspace.yaml`
  gets no Dependabot update, so a person checks it. Raise it if a fix matters for dependency-cruiser.
- A second tool needs the TypeScript API. Then compare C with D again.

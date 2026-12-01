# Contributing

Thanks for your interest in turnierwand. Bug reports, fixes, docs and translations are welcome.

## Before you start

- For a bug, open an issue. Say what you did, what you expected and what happened.
- For a larger change, open an issue first so that we can agree on the approach.
- Security problems: do not open an issue. See [SECURITY.md](SECURITY.md).

## Your first pull request

turnierwand is licensed under the [AGPL-3.0](LICENSE). Before we can merge your first pull request,
you must sign the [Contributor License Agreement](CLA.md). The CLA bot comments on your pull
request with a link. You sign once through that link, and the bot remembers it for later
pull requests. The CLA lets the maintainer distribute your change under the AGPL-3.0 and, if needed,
under other license terms. You keep the copyright of your change.

## Development

Requirements: Node.js 22 or later, pnpm 10.

```sh
pnpm install
pnpm db:migrate:local
pnpm dev
```

`pnpm check` runs formatting, lint, typecheck and tests. It must pass before you open a pull
request. The pre-commit hook runs the fast part of it.

Agents and humans follow the same project rules; they are in [AGENTS.md](AGENTS.md).

## CI checks

CI runs these checks for every pull request:

- **Module boundaries.** `pnpm boundaries` runs dependency-cruiser with the rules in
  `.dependency-cruiser.mjs`. Dependencies point downwards only, and `src/` and `public/js/` do not
  import each other. Rule violations only warn until 2026-12-15, then they block a pull request. A broken
  check (config or parse error) fails the job from the start.
- **CI duration.** The `duration` job compares the wall time of the run, and the median of the last
  20 successful `pull_request` runs of the CI workflow, with a budget of 5 minutes. It writes both
  numbers and the sample size to the job summary and warns when a number is over the budget. It
  never blocks, also when the GitHub API fails.
- **Formatting.** `pnpm format:check` runs oxfmt, not Prettier, and `typescript` is version 7.
  Both differ from the maintainer's default toolchain.
  [ADR 0001](docs/adr/0001-toolchain-deviations.md) gives the reasons and when to re-check them.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/): `fix(plan): order groups by
  head-to-head`. The commit-msg hook checks this.
- Keep a pull request to one topic. Add or update tests for every behavior change.
- Pull requests are squash-merged, so the PR title must follow the same format.
- New user-facing text needs an entry in every catalog in `src/i18n/`.

## Translations

Add a file to `src/i18n/` that matches the shape of `en.ts`, register it in `src/i18n/index.ts`,
and run `pnpm test`.

## Maintainer

The project currently has one maintainer, who reviews and merges pull requests and cuts releases.

## Code of conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).

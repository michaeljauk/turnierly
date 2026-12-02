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

## Property tests

`test/property/` holds property tests with [fast-check](https://fast-check.dev). A property test
generates many inputs and checks a rule that must hold for all of them. They cover:

- the plan: every pair meets once per leg, no team plays twice in one time slot, home and away
  games differ by at most one, the time of each slot follows from match length and pause;
- the group table: each team gets the points of its own results, goals and matches played add up,
  the order does not depend on the order of entry, the plain criteria (points, goal difference,
  goals for) apply in the configured order up to the first head-to-head or penalties;
- team rename, through the room command: groups, matches, results and final-round references stay,
  the tournament still validates, renaming back gives the original tournament, and a name another
  team has is refused in any spelling.

Run them with `pnpm test:property`. They use a fixed seed and a fixed number of runs (constants in
`test/property/support.ts`), so a failure repeats. fast-check prints the shrunk counterexample.

For now they run in warn mode: `pnpm test` and `pnpm check` skip them, and the CI job `property`
may fail without blocking a pull request. A failing property is a finding to read, not a gate.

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

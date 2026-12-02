#!/bin/sh
# Applies the D1 migrations, then deploys the Worker. Both steps get the same extra arguments,
# so `pnpm run deploy -- -c wrangler.local.jsonc` migrates and deploys against one config.
set -eu

# pnpm passes the "--" separator on to the script.
if [ "${1:-}" = "--" ]; then shift; fi

commit=$(git rev-parse --short=9 HEAD 2>/dev/null || true)

# Preflight before anything changes: the config must have the asset binding, and the asset
# version is a content hash of public/ (src/assets.ts). It never prints the config.
assets=$(node scripts/deploy-prep.mjs "$@")

wrangler d1 migrations apply DB --remote "$@"
wrangler deploy --define "__BUILD_COMMIT__:\"${commit}\"" --define "__ASSET_VERSION__:\"${assets}\"" "$@"

#!/bin/sh
# Applies the D1 migrations, then deploys the Worker. Both steps get the same extra arguments,
# so `pnpm run deploy -- -c wrangler.local.jsonc` migrates and deploys against one config.
set -eu

# pnpm passes the "--" separator on to the script.
if [ "${1:-}" = "--" ]; then shift; fi

commit=$(git rev-parse --short=9 HEAD 2>/dev/null || true)

wrangler d1 migrations apply DB --remote "$@"
wrangler deploy --define "__BUILD_COMMIT__:\"${commit}\"" "$@"

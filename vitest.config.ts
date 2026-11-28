import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The build sets the commit at deploy time; tests use a fixed value.
const BUILD_COMMIT = '"testcommit1234"';
// The default 5 s fails tests on a loaded machine, e.g. in the pre-push hook.
const TEST_TIMEOUT = 30_000;

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          // Tests reach no real host.
          outboundService() {
            return new Response("no network in tests", { status: 502 });
          },
          bindings: { TEST_MIGRATIONS: migrations },
        },
      }),
    ],
    define: { __BUILD_COMMIT__: BUILD_COMMIT },
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      testTimeout: TEST_TIMEOUT,
    },
  };
});

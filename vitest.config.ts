import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The build sets the commit at deploy time; tests use a fixed value.
const BUILD_COMMIT = '"testcommit1234"';
// The default 5 s fails tests on a loaded machine, e.g. in the pre-push hook.
const TEST_TIMEOUT = 30_000;
const NODE_TESTS = "test/**/*.node.test.ts";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    test: {
      testTimeout: TEST_TIMEOUT,
      projects: [
        {
          extends: true,
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                // Tests reach no real host.
                outboundService() {
                  return new Response("no network in tests", { status: 502 });
                },
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  // Test-only values. Real deployments set these as secrets.
                  SESSION_SECRET: "test-session-secret-with-at-least-32-chars",
                  SETUP_TOKEN: "test-setup-token",
                  PUBLIC_URL: "https://turnierwand.example",
                },
              },
            }),
          ],
          test: {
            name: "workers",
            // Every test file outside node_modules, so a new test anywhere cannot drop out of both projects.
            include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)"],
            exclude: [NODE_TESTS, "**/node_modules/**"],
            setupFiles: ["./test/apply-migrations.ts"],
          },
        },
        {
          // Tests that start Node child processes cannot run in the Workers runtime.
          extends: true,
          test: { name: "node", include: [NODE_TESTS] },
        },
      ],
    },
    define: { __BUILD_COMMIT__: BUILD_COMMIT },
  };
});

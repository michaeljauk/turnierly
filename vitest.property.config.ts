import { defineConfig } from "vitest/config";

// Property tests run in plain Node: the core is pure logic and needs no Workers runtime.
// They are not part of `pnpm test`, so they cannot block a push or a merge (see docs/testing.md).
const PROPERTY_TIMEOUT = 60_000;

export default defineConfig({
  test: {
    include: ["test/property/**/*.test.ts"],
    testTimeout: PROPERTY_TIMEOUT,
  },
});

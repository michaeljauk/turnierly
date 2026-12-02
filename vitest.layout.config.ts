import { defineConfig } from "vitest/config";

// The TV layout check runs in a real browser, outside the Workers runtime of `vitest.config.ts`.
export default defineConfig({
  test: {
    include: ["test/layout/*.layout.ts"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});

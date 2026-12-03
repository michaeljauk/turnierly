import { describe, expect, it } from "vitest";
import { navTarget } from "../public/js/nav-core.js";
import { MODULE_GRAPH } from "../src/assets";

// A helper page keeps its timers, its live poll and its send queue until the document goes away.
// That is right only while no module changes the page in place: nav.js would swap the body and
// leave the timers running (`onLeave` and `whileAlive` in page.js are for that case).
describe("how a helper page is left", () => {
  const here = new URL("https://example.test/h/abcdef123456");

  it("never loads the page change without reload", () => {
    expect(MODULE_GRAPH["helper.js"]).toBeDefined();
    expect(MODULE_GRAPH["helper.js"]).not.toContain("nav.js");
  });

  it("loads the helper page and every link on it as a normal page", () => {
    expect(navTarget("/h/abcdef123456?field=2", here)).toBeNull();
    expect(navTarget("/h/other", new URL("https://example.test/admin"))).toBeNull();
    // Control: an organiser link qualifies, so the null above is the helper rule and not a bug.
    expect(navTarget("/admin", here)?.pathname).toBe("/admin");
  });
});

import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PANEL_MS } from "../../public/js/tv-panels.js";
import { FIXTURES, tvSnapshot } from "./fixtures";
import { inspectScreen, type Limits } from "./inspect-screen";
import { startTvSite, TV_PATH } from "./tv-site";

// Renders the TV page with the real style sheets and scripts in headless Chrome and checks what a
// person in the stands needs: the live match on screen, nothing cut, readable sizes, no empty
// band. Sizes are those for a 1920x1080 TV (Annahme: 50 inch, viewers 5 to 10 m away); other
// windows keep the same proportions.

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 3840, height: 2160 },
  { width: 1080, height: 1920 },
];

/** Sizes at 1920x1080. A portrait TV has the pixel pitch of a landscape one: 1080 wide is scale 1. */
const AT_1080P = { text: 20, matchName: 40, liveScore: 120, rowName: 28, row: 44 };
/** Largest share of the window height that may hold no text. */
const MAX_EMPTY_BAND = 0.25;

const scaleOf = ({ width, height }: { width: number; height: number }): number =>
  width < height ? width / 1080 : Math.min(width / 1920, height / 1080);

const limitsAt = (viewport: { width: number; height: number }): Limits => {
  const scale = scaleOf(viewport);
  return {
    text: AT_1080P.text * scale,
    matchName: AT_1080P.matchName * scale,
    liveScore: AT_1080P.liveScore * scale,
    rowName: AT_1080P.rowName * scale,
    row: AT_1080P.row * scale,
  };
};

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ executablePath: process.env.TV_LAYOUT_CHROME || undefined });
});
afterAll(async () => {
  await browser.close();
});

/** Opens the TV page with a clock that only the test moves, and waits for the first layout. */
async function openTv(
  origin: string,
  viewport: { width: number; height: number },
  reducedMotion: "reduce" | "no-preference" = "no-preference",
): Promise<Page> {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  await page.clock.install();
  await page.routeWebSocket(/\/ws$/, () => {});
  await page.goto(`${origin}${TV_PATH}`);
  await page.waitForFunction("document.fonts.status === 'loaded'");
  await page.waitForTimeout(300);
  return page;
}

describe.each(Object.entries(FIXTURES))("TV page: %s", (_name, spec) => {
  let site: Awaited<ReturnType<typeof startTvSite>>;
  beforeAll(async () => {
    site = await startTvSite(tvSnapshot(spec));
  });
  afterAll(async () => {
    await site.stop();
  });

  it.each(VIEWPORTS)("keeps every panel readable at $width x $height", async (viewport) => {
    const page = await openTv(site.origin, viewport);
    const limits = limitsAt(viewport);
    const first = await page.evaluate(inspectScreen, limits);
    const reports = [first];
    for (let panel = 1; panel < first.rotation; panel++) {
      await page.clock.runFor(PANEL_MS);
      reports.push(await page.evaluate(inspectScreen, limits));
    }
    await page.context().close();
    for (const report of reports) {
      const where = report.panels.join("+");
      expect(report.violations, where).toEqual([]);
      const showsMatches = report.panels.some((kind) => kind === "now" || kind === "plan");
      expect(report.liveOnScreen, where).toBe(showsMatches ? spec.live : 0);
      expect(report.emptyBand, where).toBeLessThanOrEqual(MAX_EMPTY_BAND);
    }
  });
});

describe("TV page: motion", () => {
  let site: Awaited<ReturnType<typeof startTvSite>>;
  beforeAll(async () => {
    site = await startTvSite(tvSnapshot(FIXTURES["36 matches"]!));
  });
  afterAll(async () => {
    await site.stop();
  });

  const animations = (page: Page) =>
    page.evaluate(`({
      panel: getComputedStyle(document.querySelector(".tv-panel:not([hidden])")).animationName,
      progress: getComputedStyle(document.querySelector(".tv-progress li.on"), "::after").animationName,
    })`);

  it("animates the panel change and the progress mark", async () => {
    const page = await openTv(site.origin, VIEWPORTS[0]!);
    expect(await animations(page)).toEqual({ panel: "tv-panel-in", progress: "tv-progress" });
    await page.context().close();
  });

  it("changes panels without animation for people who ask for reduced motion", async () => {
    const page = await openTv(site.origin, VIEWPORTS[0]!, "reduce");
    expect(await animations(page)).toEqual({ panel: "none", progress: "none" });
    await page.context().close();
  });
});

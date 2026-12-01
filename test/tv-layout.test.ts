import { describe, expect, it } from "vitest";
import { fullLayout, MAX_ROW, MIN_ROW } from "../public/js/tv-layout.js";

const css = (glob: Record<string, string>) => Object.values(glob)[0] ?? "";
const appCss = css(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const tvCss = css(
  import.meta.glob<string>("../public/css/tv.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

describe("tv full view: rows per column", () => {
  it("shows every match in a portrait window, whatever the card height", () => {
    for (const room of [40, 74, 120, 900]) {
      const layout = fullLayout({ room, screen: 844, matchCount: 36, portrait: true });
      expect(layout.perColumn).toBe("all");
      expect(layout.rowHeight).toBeNull();
    }
  });

  it("fits the rows into the card in a landscape window", () => {
    const screen = 1080;
    const room = 930;
    const { perColumn, rows, rowHeight } = fullLayout({
      room,
      screen,
      matchCount: 28,
      portrait: false,
    });
    expect(perColumn).toBe(Math.floor(room / (MIN_ROW * screen)) - 1);
    expect(rows).toBe(14);
    expect(rowHeight).toBeLessThanOrEqual(MAX_ROW * screen);
    expect(rowHeight! * (rows + 1)).toBeLessThanOrEqual(room);
  });

  it("gives a short plan rows of at most the largest row height", () => {
    const { rows, rowHeight } = fullLayout({
      room: 930,
      screen: 1080,
      matchCount: 3,
      portrait: false,
    });
    expect(rows).toBe(2);
    expect(rowHeight).toBe(MAX_ROW * 1080);
  });
});

describe("tv full view: style sheet", () => {
  it("lays the schedule out with fixed columns in a landscape window", () => {
    const landscape = /@media \(aspect-ratio >= 1\) \{[\s\S]*?\n\}\n/.exec(tvCss)?.[0] ?? "";
    expect(landscape).toMatch(/\.tv-full \.schedule \{[^}]*table-layout: fixed;/);
    expect(landscape).toMatch(/th:nth-child\(7\) \{\s*width:/);
  });

  it("zooms the sign-in pages only where the browser has zoom", () => {
    const supports = /@supports \(zoom: 1\) \{([\s\S]*?)\n\}\n/.exec(appCss)?.[1] ?? "";
    const zoomDeclarations = appCss.match(/^\s*zoom: /gm) ?? [];
    expect(zoomDeclarations.length).toBeGreaterThan(0);
    expect(supports.match(/^\s*zoom: /gm) ?? []).toHaveLength(zoomDeclarations.length);
  });

  it("keeps the page gutter on the zoomed sign-in page", () => {
    expect(appCss).toMatch(/calc\(\(100vw - 2 \* var\(--gutter\)\) \/ var\(--zoom\)\)/);
  });
});

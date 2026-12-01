import { describe, expect, it } from "vitest";
import { scoreParts } from "../public/js/score.js";
import {
  afterFonts,
  debounce,
  fullLayout,
  layoutGate,
  layoutKey,
  MAX_ROW,
  MIN_ROW,
  rowsThatFit,
  settleFull,
  tableUse,
  usesOneField,
  windowStart,
} from "../public/js/tv-layout.js";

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

describe("tv full view: tall rows and result cell", () => {
  it("caps the rows per column below what the smallest row height allows", () => {
    const base = { room: 930, screen: 1080, matchCount: 36, portrait: false };
    const free = fullLayout(base);
    const capped = fullLayout({ ...base, limit: 11 });
    expect(free.perColumn).toBeGreaterThan(11);
    expect(capped.perColumn).toBe(11);
    expect(capped.rows).toBe(11);
    expect(capped.rowHeight! * (capped.rows + 1)).toBeLessThanOrEqual(base.room);
  });

  it("hides the field column only when all matches share one field", () => {
    expect(usesOneField([{ field: 1 }, { field: 1 }])).toBe(true);
    expect(usesOneField([{ field: 1 }, { field: 2 }])).toBe(false);
  });

  it("splits a shoot-out result into the main score and the penalty text", () => {
    const format = (p: { home: number; away: number }) => `${p.home}:${p.away} n. N.`;
    const penalties = { home: 4, away: 3 };
    expect(scoreParts({ score: { home: 2, away: 2 }, penalties }, format)).toEqual({
      main: "2:2",
      penalty: "4:3 n. N.",
    });
    expect(scoreParts({ score: { home: 1, away: 0 }, penalties: null }, format)).toEqual({
      main: "1:0",
      penalty: null,
    });
    expect(scoreParts({ score: null, penalties: null }, format).main).toBe("");
  });

  it("wraps names to two lines and puts the penalty text on its own line", () => {
    expect(tvCss).toMatch(/\.clamp \{[^}]*-webkit-line-clamp: 2;/);
    expect(tvCss).toMatch(/\.score-pen \{[^}]*display: block;/);
    expect(tvCss).toMatch(/\.no-field td:nth-child\(3\) \{\s*display: none;/);
  });
});

/** A card of `room` px on a `screen` px high window, whose rows are `rowPx` tall. */
function plan(input: {
  room: number;
  screen?: number;
  matchCount: number;
  openIndex: number;
  rowPx: number;
}) {
  const drawn: { from: number; perColumn: number; rows: number }[] = [];
  const measure = (limit: number, matchCount: number) =>
    fullLayout({
      room: input.room,
      screen: input.screen ?? 1080,
      matchCount,
      portrait: false,
      limit,
    });
  const passes = settleFull({
    matchCount: input.matchCount,
    openIndex: input.openIndex,
    measure,
    draw: (from, layout) =>
      // A landscape window never shows "all".
      drawn.push({ from, perColumn: Number(layout.perColumn), rows: layout.rows }),
    used: () => ({
      used: ((drawn.at(-1)?.rows ?? 0) + 1) * input.rowPx,
      room: input.room,
      header: input.rowPx,
      tallest: input.rowPx,
    }),
  });
  return { passes, drawn, last: drawn.at(-1)! };
}

const tvJs = css(
  import.meta.glob<string>("../public/js/tv.js", { query: "?raw", import: "default", eager: true }),
);

describe("tv full view: page wiring", () => {
  // tv.js needs a page, so these read its source: a removed call site fails here.
  it("lays out through settleFull, skipping a render whose layout key is unchanged", () => {
    expect(tvJs).toMatch(/settleFull\(\{/);
    expect(tvJs).toMatch(/if \(!gate\.needsDraw\(currentKey\(\), force\)\) return;/);
    expect(tvJs).toMatch(/gate\.drawn\(currentKey\(\)\);/);
  });

  it("lays out again once for late fonts, and on a debounced resize, in the full view only", () => {
    const full = /\nif \(full\) \{([\s\S]*?)\n\}\n/.exec(tvJs)?.[1] ?? "";
    expect(full).toMatch(/debounce\(render, RESIZE_DELAY_MS\)/);
    expect(full).toMatch(/afterFonts\(document\.fonts, \(\) => render\(true\)\)/);
  });

  it("measures overflow from the drawn tables and keeps the penalty text below only in the full view", () => {
    expect(tvJs).toMatch(/tableUse\(/);
    expect(tvJs).toMatch(/penaltyBelow: true/);
  });
});

describe("tv full view: layout passes", () => {
  it("draws once when the rows fit", () => {
    const { passes, last } = plan({ room: 930, matchCount: 36, openIndex: 12, rowPx: 50 });
    expect(passes).toBe(1);
    expect(last.rows).toBe(14);
  });

  it("draws twice when taller rows overflow, with the rows estimated from the measured height", () => {
    const { passes, last } = plan({ room: 930, matchCount: 60, openIndex: 20, rowPx: 78 });
    expect(passes).toBe(2);
    expect(last.rows).toBe(10);
    expect((last.rows + 1) * 78).toBeLessThanOrEqual(930);
  });

  it("fits a tall card in two passes", () => {
    const { passes, last } = plan({ room: 500, matchCount: 60, openIndex: 20, rowPx: 160 });
    expect(passes).toBe(2);
    expect(last.rows).toBe(2);
  });

  it("stops at one row per column when nothing fits", () => {
    const { passes, last } = plan({ room: 400, matchCount: 60, openIndex: 20, rowPx: 400 });
    expect(last.rows).toBe(1);
    expect(passes).toBe(2);
  });

  it("estimates the rows that fit below the rows drawn and at least one", () => {
    expect(rowsThatFit({ rows: 16, room: 930, header: 40, tallest: 78 })).toBe(11);
    expect(rowsThatFit({ rows: 16, room: 930, header: 78, tallest: 78 })).toBe(10);
    expect(rowsThatFit({ rows: 16, room: 930, header: 30, tallest: 30 })).toBe(15);
    expect(rowsThatFit({ rows: 3, room: 100, header: 40, tallest: 400 })).toBe(1);
    expect(rowsThatFit({ rows: 5, room: 100, header: 0, tallest: 0 })).toBe(4);
  });
});

describe("tv full view: window start", () => {
  it("starts four matches before the first open one when the columns are tall", () => {
    expect(windowStart(10, "all")).toBe(6);
    expect(windowStart(10, 12)).toBe(6);
    expect(windowStart(2, 12)).toBe(0);
  });

  it("keeps the first open match inside the window at any column height", () => {
    for (const perColumn of [1, 2, 3, 4, 8, 12]) {
      const from = windowStart(20, perColumn);
      expect(from).toBeLessThanOrEqual(20);
      expect(from + perColumn * 2).toBeGreaterThan(20);
    }
  });

  it("draws the live match on a card that holds one row per column", () => {
    const { last } = plan({ room: 60, matchCount: 40, openIndex: 20, rowPx: 90 });
    expect(last.perColumn).toBe(1);
    expect(last.from).toBeLessThanOrEqual(20);
    expect(last.from + last.perColumn * 2).toBeGreaterThan(20);
  });
});

describe("tv full view: card fit, key, fonts and resize", () => {
  const card = { top: 100, bottom: 1000 };
  const padding = { top: 20, bottom: 30 };

  it("measures what the tables use of the card content", () => {
    expect(tableUse([{ bottom: 500 }, { bottom: 960 }], card, padding)).toEqual({
      used: 840,
      room: 850,
      header: 0,
      tallest: 0,
    });
    const rows = { header: [{ height: 40 }], body: [{ height: 60 }, { height: 78 }] };
    expect(tableUse([{ bottom: 500 }], card, padding, rows)).toMatchObject({
      header: 40,
      tallest: 78,
    });
    const over = tableUse([{ bottom: 990 }], card, padding);
    expect(over.used).toBeGreaterThan(over.room);
    expect(tableUse([], card, padding).used).toBe(0);
  });

  it("changes the layout key with each input of the layout", () => {
    const base = {
      version: 3,
      width: 800,
      height: 600,
      matchCount: 20,
      oneField: true,
      portrait: false,
    };
    const keys = new Set([
      layoutKey(base),
      layoutKey({ ...base, version: 4 }),
      layoutKey({ ...base, width: 801 }),
      layoutKey({ ...base, height: 601 }),
      layoutKey({ ...base, matchCount: 21 }),
      layoutKey({ ...base, oneField: false }),
      layoutKey({ ...base, portrait: true }),
    ]);
    expect(keys.size).toBe(7);
    expect(layoutKey({ ...base })).toBe(layoutKey(base));
  });

  it("draws again only for a new key or a forced render", () => {
    const gate = layoutGate();
    expect(gate.needsDraw("a")).toBe(true);
    gate.drawn("a");
    expect(gate.needsDraw("a")).toBe(false);
    expect(gate.needsDraw("a", true)).toBe(true);
    expect(gate.needsDraw("b")).toBe(true);
  });

  it("runs once after fonts that are still loading, and never for loaded fonts", async () => {
    let finish: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let runs = 0;
    expect(afterFonts({ status: "loading", ready }, () => (runs += 1))).toBe(true);
    expect(runs).toBe(0);
    finish();
    await ready;
    await Promise.resolve();
    expect(runs).toBe(1);

    expect(afterFonts({ status: "loaded", ready: Promise.resolve() }, () => (runs += 1))).toBe(
      false,
    );
    expect(afterFonts(undefined, () => (runs += 1))).toBe(false);
    await Promise.resolve();
    expect(runs).toBe(1);
  });

  it("runs a rapid series of resizes once, after the delay", () => {
    const queue: { run: () => void; ms: number; id: number }[] = [];
    let nextId = 0;
    const timers = {
      setTimeout: (run: () => void, ms: number) => {
        queue.push({ run, ms, id: ++nextId });
        return nextId;
      },
      clearTimeout: (id: unknown) => {
        const at = queue.findIndex((entry) => entry.id === id);
        if (at >= 0) queue.splice(at, 1);
      },
    };
    let runs = 0;
    const onResize = debounce(() => (runs += 1), 150, timers);
    for (let i = 0; i < 20; i += 1) onResize();
    expect(queue).toHaveLength(1);
    expect(queue[0]!.ms).toBe(150);
    queue[0]!.run();
    expect(runs).toBe(1);
  });

  it("sizes the penalty line for a hall and keeps the result column wide enough", () => {
    const pen = /\.score-pen \{[^}]*font-size: ([\d.]+)em;/.exec(tvCss)?.[1];
    expect(Number(pen)).toBeGreaterThanOrEqual(0.7);
    const column = /th:nth-child\(7\) \{\s*width: calc\(([\d.]+)em/.exec(tvCss)?.[1];
    expect(Number(column)).toBeGreaterThanOrEqual(7);
  });
});

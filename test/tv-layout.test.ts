import { afterEach, describe, expect, it, vi } from "vitest";
import { scoreParts } from "../public/js/score.js";
import {
  afterFonts,
  anchorSpan,
  cardBox,
  columnMatches,
  columnOptions,
  debounce,
  earlierOpen,
  fullLayout,
  layoutFull,
  layoutGate,
  layoutKey,
  listenFull,
  MAX_ROW,
  MIN_ROW,
  rowsThatFit,
  settleFull,
  tableUse,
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

/** Width of a table of the plan in its own em, measured at 1920x1080 with two fields. */
const TABLE_EM = 30.96;
/** Width in em of the fixed column `nth` of the full view (`th:nth-child(nth)`). */
const columnEm = (nth: number) =>
  Number(new RegExp(`th:nth-child\\(${nth}\\) \\{\\s*width: calc\\(([\\d.]+)em`).exec(tvCss)?.[1]);

/**
 * Width in em of the number column for `digits` digits: a share per digit plus the cell padding.
 * The header type is smaller than the table type, so the rule divides by `--label-scale`: it
 * has to, or the column is too narrow by that factor.
 */
const nrEm = (digits: number) => {
  const rule =
    /th:nth-child\(1\) \{\s*width: calc\(\(max\(var\(--nr-digits, (\d)\), 2\) \* ([\d.]+)em \+ ([\d.]+)em\) \/ var\(--label-scale\)\);/.exec(
      tvCss,
    );
  expect(rule, "number column rule, divided by the label scale").not.toBeNull();
  return digits * Number(rule![2]) + Number(rule![3]);
};
/** The number of digits that the style sheet assumes when a table has none set. */
const defaultDigits = () => Number(/--nr-digits, (\d)\)/.exec(tvCss)?.[1]);

afterEach(() => {
  vi.useRealTimers();
});

describe("tv full view: rows per column", () => {
  it("shows every match in a portrait window, whatever the card height", () => {
    for (const room of [40, 74, 120, 900]) {
      const layout = fullLayout({
        room,
        screen: 844,
        matchCount: 36,
        portrait: true,
        limit: Infinity,
      });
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
      limit: Infinity,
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
      limit: Infinity,
    });
    expect(rows).toBe(2);
    expect(rowHeight).toBe(MAX_ROW * 1080);
  });
});

describe("tv full view: style sheet", () => {
  it("lays the schedule out with fixed columns in a landscape window", () => {
    const landscape =
      /@media \(aspect-ratio >= 1\), \(min-width: 700px\) \{[\s\S]*?\n\}\n/.exec(tvCss)?.[0] ?? "";
    expect(landscape).toMatch(/\.tv-plan \.schedule \{[^}]*table-layout: fixed;/);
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
    const base = {
      room: 930,
      screen: 1080,
      matchCount: 36,
      portrait: false,
      limit: Infinity,
    };
    const free = fullLayout(base);
    const capped = fullLayout({ ...base, limit: 11 });
    expect(free.perColumn).toBeGreaterThan(11);
    expect(capped.perColumn).toBe(11);
    expect(capped.rows).toBe(11);
    expect(capped.rowHeight! * (capped.rows + 1)).toBeLessThanOrEqual(base.room);
  });

  it("hides the field column only when all matches share one field", () => {
    const options = (fields: number[]) =>
      columnOptions(fields.map((field, i) => ({ field, number: i + 1 })));
    expect(options([1, 1]).hideField).toBe(true);
    expect(options([1, 2]).hideField).toBe(false);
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

  it("stacks the panels of a one-field tournament on a portrait TV only", () => {
    const rule =
      /@media \(aspect-ratio < 1\) and \(min-width: 700px\) \{\s*\.tv-split \.tv-body\[data-rotation="off"\]\[data-fields="one"\] \{([^}]*)\}/.exec(
        tvCss,
      );
    expect(rule?.[1]).toMatch(/grid-template-columns: minmax\(0, 1fr\);/);
    expect(rule?.[1]).toMatch(/grid-template-rows: minmax\(0, 3fr\) minmax\(0, 2fr\);/);
  });

  it("wraps names to two lines and puts the penalty text on its own line", () => {
    expect(tvCss).toMatch(/\.clamp \{[^}]*-webkit-line-clamp: 2;/);
    expect(tvCss).toMatch(/\.score-pen \{[^}]*display: block;/);
  });
});

/** A card of `room` px on a `screen` px high window, whose rows are `rowPx` tall. */
function plan(input: {
  room: number;
  screen?: number;
  matchCount: number;
  anchor: number;
  rowPx: number;
}) {
  const drawn: { from: number; perColumn: number; rows: number }[] = [];
  const measure = ({
    limit,
    matchCount,
    lead,
  }: {
    limit: number;
    matchCount: number;
    lead: number;
  }) =>
    fullLayout({
      room: input.room - lead,
      screen: input.screen ?? 1080,
      matchCount,
      portrait: false,
      limit,
    });
  settleFull({
    matchCount: input.matchCount,
    span: { first: input.anchor, last: input.anchor },
    measure,
    draw: (from, layout) =>
      // A landscape window never shows "all".
      drawn.push({
        from,
        perColumn: Number(layout.perColumn),
        rows: layout.rows,
      }),
    used: () => ({
      used: ((drawn.at(-1)?.rows ?? 0) + 1) * input.rowPx,
      room: input.room,
      lead: 0,
      header: input.rowPx,
      tallest: input.rowPx,
    }),
  });
  return { passes: drawn.length, drawn, last: drawn.at(-1)! };
}

describe("tv full view: layout passes", () => {
  it("draws once when the rows fit", () => {
    const { passes, last } = plan({
      room: 930,
      matchCount: 36,
      anchor: 12,
      rowPx: 50,
    });
    expect(passes).toBe(1);
    expect(last.rows).toBe(14);
  });

  it("draws twice when taller rows overflow, with the rows estimated from the measured height", () => {
    const { passes, last } = plan({
      room: 930,
      matchCount: 60,
      anchor: 20,
      rowPx: 78,
    });
    expect(passes).toBe(2);
    expect(last.rows).toBe(10);
    expect((last.rows + 1) * 78).toBeLessThanOrEqual(930);
  });

  it("fits a tall card in two passes", () => {
    const { passes, last } = plan({
      room: 500,
      matchCount: 60,
      anchor: 20,
      rowPx: 160,
    });
    expect(passes).toBe(2);
    expect(last.rows).toBe(2);
  });

  it("stops at one row per column when nothing fits", () => {
    const { passes, last } = plan({
      room: 400,
      matchCount: 60,
      anchor: 20,
      rowPx: 400,
    });
    expect(last.rows).toBe(1);
    expect(passes).toBe(2);
  });

  it("accepts one pixel over the room for the card border and draws again from two", () => {
    for (const [over, passes] of [
      [1, 1],
      [2, 2],
    ] as const) {
      let draws = 0;
      settleFull({
        matchCount: 60,
        span: { first: 20, last: 20 },
        measure: ({ limit, matchCount }) =>
          fullLayout({ room: 930, screen: 1080, matchCount, portrait: false, limit }),
        draw: () => (draws += 1),
        used: () => ({
          used: draws === 1 ? 930 + over : 900,
          room: 930,
          lead: 0,
          header: 40,
          tallest: 40,
        }),
      });
      expect(draws).toBe(passes);
    }
  });

  it("lays the rows out again below a line that took room above the tables", () => {
    const drawn: { perColumn: number | "all"; room: number }[] = [];
    settleFull({
      matchCount: 60,
      span: { first: 45, last: 45 },
      measure: ({ limit, matchCount, lead }) => {
        const layout = fullLayout({
          room: 930 - lead,
          screen: 1080,
          matchCount,
          portrait: false,
          limit,
        });
        drawn.push({ perColumn: layout.perColumn, room: 930 - lead });
        return layout;
      },
      draw: () => {},
      // A 30 px line above the tables; the rows take the room they were given.
      used: () => ({ used: 30 + drawn.at(-1)!.room, room: 930, lead: 30, header: 50, tallest: 50 }),
    });
    expect(drawn.map((pass) => pass.room)).toEqual([930, 900]);
    expect(drawn[1]!.perColumn).toBe(Math.floor(900 / (MIN_ROW * 1080)) - 1);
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
  const matches = (count: number, status: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => ({ status: status(index), number: index + 1 }));
  /** Two fields: the matches before `live` final, the ones in `live` live, the rest scheduled. */
  const withLive = (count: number, live: number[]) =>
    matches(count, (i) =>
      live.includes(i) ? "live" : i < Math.min(...live) ? "final" : "scheduled",
    );

  it("anchors on the first live match, else the first match that is not final", () => {
    const delayed = matches(60, (i) => (i < 15 ? "final" : i === 45 ? "live" : "scheduled"));
    expect(anchorSpan(delayed)).toEqual({ first: 45, last: 45 });
    expect(anchorSpan(matches(60, (i) => (i < 15 ? "final" : "scheduled")))).toEqual({
      first: 15,
      last: 15,
    });
    expect(anchorSpan(matches(10, () => "final"))).toEqual({ first: 10, last: 10 });
    expect(anchorSpan([])).toEqual({ first: 0, last: 0 });
  });

  it("spans every live match, also with an open match before them", () => {
    const twoLive = matches(40, (i) =>
      i === 20 || i === 21 ? "live" : i < 20 && i !== 10 ? "final" : "scheduled",
    );
    expect(anchorSpan(twoLive)).toEqual({ first: 20, last: 21 });
    expect(anchorSpan(withLive(40, [20, 23, 26]))).toEqual({ first: 20, last: 26 });
  });

  /** The matches of the window that `windowStart` gives, as indexes. */
  const windowOf = (live: number[], perColumn: number, count = 60) => {
    const span = anchorSpan(withLive(count, live));
    const from = windowStart({ span, perColumn, matchCount: count });
    return { span, from, to: Math.min(count, from + perColumn * 2) - 1 };
  };

  it("starts four matches before the first anchor when the columns are tall", () => {
    const at = (first: number, perColumn: number | "all") =>
      windowStart({ span: { first, last: first }, perColumn, matchCount: 60 });
    expect(at(10, "all")).toBe(6);
    expect(at(10, 12)).toBe(6);
    expect(at(2, 12)).toBe(0);
  });

  it("shows the newest live match with up to four matches after it, in every plan shape", () => {
    const shapes: Record<string, number[]> = {
      "live far apart": [2, 40],
      "live apart, the later one at the end of the plan": [15, 40],
      "single live": [44],
      neighbours: [40, 41],
      "live first": [0],
      "live last": [59],
    };
    for (const [name, live] of Object.entries(shapes)) {
      for (const perColumn of [1, 2, 3, 12, 13]) {
        const size = perColumn * 2;
        const { span, from, to } = windowOf(live, perColumn);
        const newest = span.last;
        const spanLength = newest - span.first + 1;
        const tiny = size <= 4;
        // A tiny window holds the first live match first, then what is left of it; a larger window
        // gives the newest live match its followers first.
        const room = tiny ? Math.max(0, size - spanLength) : size - 1;
        const followers = Math.min(4, room, 59 - newest);
        const holdsFirst = tiny ? spanLength <= size : spanLength + followers <= size;
        expect(
          from,
          `${name}, ${perColumn} rows: starts at or before the newest`,
        ).toBeLessThanOrEqual(newest);
        expect(to, `${name}, ${perColumn} rows: holds its followers`).toBeGreaterThanOrEqual(
          newest + followers,
        );
        expect(
          from <= span.first,
          `${name}, ${perColumn} rows: the first live match shows only if it fits with the followers`,
        ).toBe(holdsFirst);
        expect(
          from,
          `${name}, ${perColumn} rows: no empty rows at the start`,
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("gives the newest live match its followers before it keeps the first live match", () => {
    // Match 16 and match 41 of 60 in a window of 26 rows (1920x400): both would fit exactly, with
    // no match after 41. The followers win and match 16 goes to the hint.
    const { from, to } = windowOf([15, 40], 13);
    expect(from).toBe(19);
    expect(to).toBe(44);
    expect(earlierOpen(withLive(60, [15, 40]), from)?.numbers[0]).toEqual({
      number: 16,
      live: true,
    });
    // With room for the followers the first live match stays: 16 to 45 is 30 rows.
    expect(windowOf([15, 40], 15)).toMatchObject({ from: 15, to: 44 });
  });

  it("puts the matches after the newest live match into the window unless it is the last", () => {
    // Match 3 and match 41 of 60: the newest one is not the last row of the window.
    for (const perColumn of [2, 3, 6, 11, 16]) {
      const { to } = windowOf([2, 40], perColumn);
      expect(to).toBeGreaterThan(40);
    }
    expect(windowOf([2, 40], 12)).toMatchObject({ from: 21, to: 44 });
    expect(windowOf([59], 12).to).toBe(59);
  });

  it("starts at a live match with fewer matches before it in a small window", () => {
    expect(windowOf([20], 1).from).toBe(20);
    expect(windowOf([20], 2).from).toBe(20);
    expect(windowOf([20], 3).from).toBe(19);
    expect(windowOf([20], 12).from).toBe(16);
  });

  it("keeps two live matches in the window when it holds both, then adds the matches after", () => {
    expect(windowOf([20, 21], 1)).toMatchObject({ from: 20, to: 21 });
    expect(windowOf([20, 23], 2)).toMatchObject({ from: 20, to: 23 });
    expect(windowOf([20, 21], 3)).toMatchObject({ from: 20, to: 25 });
    expect(windowOf([20, 23], 4)).toMatchObject({ from: 20, to: 27 });
    expect(windowOf([20, 21], 12).from).toBe(16);
  });

  it("drops the first live match from the window when it cannot hold both", () => {
    expect(windowOf([20, 22], 1).from).toBe(22);
    expect(windowOf([20, 24], 2).from).toBe(24);
    expect(windowOf([2, 40], 3).from).toBe(39);
  });

  it("starts an all-final plan at its last match on a card of one row per column", () => {
    // No match follows the plan end: the count of matches after is 0, not -1.
    const allFinal = matches(10, () => "final");
    expect(windowStart({ span: anchorSpan(allFinal), perColumn: 1, matchCount: 10 })).toBe(9);
    expect(windowStart({ span: anchorSpan(allFinal), perColumn: 2, matchCount: 10 })).toBe(7);
  });

  it("shows a live last match with the matches before it", () => {
    const at = (perColumn: number | "all") =>
      windowStart({ span: anchorSpan(withLive(28, [27])), perColumn, matchCount: 28 });
    expect(at(1)).toBe(26);
    expect(at(3)).toBe(23);
    expect(at("all")).toBe(23);
  });

  it("draws the live match on a card that holds one row per column", () => {
    const { last } = plan({ room: 60, matchCount: 40, anchor: 20, rowPx: 90 });
    expect(last.perColumn).toBe(1);
    expect(last.from).toBeLessThanOrEqual(20);
    expect(last.from + last.perColumn * 2).toBeGreaterThan(20);
  });

  it("starts a portrait plan before the first live match and shows the whole rest of the plan", () => {
    // The page scrolls: nothing follows from the window size, so the start keeps the first live
    // match, not the newest one.
    const twoLive = withLive(60, [10, 50]);
    const drawn: { from: number; rows: number }[] = [];
    settleFull({
      matchCount: twoLive.length,
      span: anchorSpan(twoLive),
      measure: ({ limit, matchCount }) =>
        fullLayout({
          room: 400,
          screen: 844,
          matchCount,
          portrait: true,
          limit,
        }),
      draw: (from, layout) => drawn.push({ from, rows: layout.rows }),
      used: () => {
        throw new Error("a portrait plan is not measured");
      },
    });
    expect(drawn).toEqual([{ from: 6, rows: 54 }]);
    expect(drawn[0]!.from + drawn[0]!.rows).toBe(60);
  });

  it("names the open matches before the window, three numbers and a count of the rest", () => {
    const delayed = matches(60, (i) =>
      i < 45 && i !== 20 ? "final" : i === 45 ? "live" : "scheduled",
    );
    expect(earlierOpen(delayed, 41)).toEqual({
      numbers: [{ number: 21, live: false }],
      more: 0,
    });
    expect(earlierOpen(delayed, 20)).toBeNull();
    const many = matches(20, (i) =>
      i % 2 === 0 && i < 12 ? "scheduled" : i === 14 ? "live" : "final",
    );
    expect(earlierOpen(many, 14)?.numbers.map((n) => n.number)).toEqual([1, 3, 5]);
    expect(earlierOpen(many, 14)?.more).toBe(3);
    expect(earlierOpen(withLive(28, [20, 21]), 20)).toBeNull();
  });

  it("marks a live match before the window and names it before the open ones", () => {
    const far = matches(60, (i) => (i === 2 || i === 40 ? "live" : "final"));
    expect(earlierOpen(far, 19)).toEqual({ numbers: [{ number: 3, live: true }], more: 0 });
    const mixed = matches(60, (i) =>
      i === 20 ? "live" : [1, 3, 5, 7].includes(i) ? "scheduled" : i < 20 ? "final" : "scheduled",
    );
    expect(earlierOpen(mixed, 20)?.numbers.map((n) => n.number)).toEqual([2, 4, 6]);
    expect(earlierOpen(mixed, 22)?.numbers).toEqual([
      { number: 2, live: false },
      { number: 4, live: false },
      { number: 21, live: true },
    ]);
    expect(earlierOpen(mixed, 22)?.more).toBe(3);
  });
});

describe("tv full view: card fit, key, fonts and resize", () => {
  const card = { top: 100, bottom: 1000 };
  const padding = { top: 20, bottom: 30 };

  it("measures what the tables use of the card content", () => {
    const none = { header: [], body: [] };
    const tables = [
      { top: 150, bottom: 500 },
      { top: 150, bottom: 960 },
    ];
    expect(tableUse(tables, card, padding, none)).toEqual({
      used: 840,
      room: 850,
      lead: 30,
      header: 0,
      tallest: 0,
    });
    const rows = {
      header: [{ height: 40 }],
      body: [{ height: 60 }, { height: 78 }],
    };
    expect(tableUse([{ top: 120, bottom: 500 }], card, padding, rows)).toMatchObject({
      lead: 0,
      header: 40,
      tallest: 78,
    });
    const over = tableUse([{ top: 120, bottom: 990 }], card, padding, none);
    expect(over.used).toBeGreaterThan(over.room);
    expect(tableUse([], card, padding, none)).toMatchObject({ used: 0, lead: 0 });
  });

  it("changes the layout key with each input of the layout", () => {
    const snapshot = {
      version: 3,
      matches: [
        { status: "final", field: 1 },
        { status: "live", field: 1 },
      ],
    };
    const base = {
      snapshot,
      card: { width: 800, height: 600 },
      screen: 1080,
      portrait: false,
    };
    const second = { status: "scheduled", field: 2 };
    const keys = new Set([
      layoutKey(base),
      layoutKey({ ...base, snapshot: { ...snapshot, version: 4 } }),
      layoutKey({ ...base, card: { width: 801, height: 600 } }),
      layoutKey({ ...base, card: { width: 800, height: 601 } }),
      layoutKey({ ...base, screen: 1081 }),
      layoutKey({
        ...base,
        snapshot: { ...snapshot, matches: [...snapshot.matches, second] },
      }),
      layoutKey({
        ...base,
        snapshot: {
          ...snapshot,
          matches: [
            { status: "final", field: 1 },
            { status: "live", field: 2 },
          ],
        },
      }),
      layoutKey({ ...base, portrait: true }),
    ]);
    expect(keys.size).toBe(8);
    expect(layoutKey({ ...base })).toBe(layoutKey(base));
  });

  it("draws again only for a new key or a forced render", () => {
    const gate = layoutGate();
    expect(gate.needsDraw("a", false)).toBe(true);
    gate.drawn("a");
    expect(gate.needsDraw("a", false)).toBe(false);
    expect(gate.needsDraw("a", true)).toBe(true);
    expect(gate.needsDraw("b", false)).toBe(true);
  });

  it("runs once after fonts that are still loading, and never for loaded fonts", async () => {
    let finish: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let runs = 0;
    afterFonts({ status: "loading", ready }, () => (runs += 1));
    expect(runs).toBe(0);
    finish();
    await ready;
    await Promise.resolve();
    expect(runs).toBe(1);

    afterFonts({ status: "loaded", ready: Promise.resolve() }, () => (runs += 1));
    afterFonts(undefined, () => (runs += 1));
    await Promise.resolve();
    expect(runs).toBe(1);
  });

  it("runs a rapid series of resizes once, after the delay", () => {
    vi.useFakeTimers();
    let runs = 0;
    const onResize = debounce(() => (runs += 1), 150);
    for (let i = 0; i < 20; i += 1) {
      onResize();
      vi.advanceTimersByTime(100);
    }
    expect(runs).toBe(0);
    vi.advanceTimersByTime(49);
    expect(runs).toBe(0);
    vi.advanceTimersByTime(1);
    expect(runs).toBe(1);
  });

  it("sizes the penalty line for a hall and keeps the result column wide enough", () => {
    const pen = /\.score-pen \{[^}]*font-size: ([\d.]+)em;/.exec(tvCss)?.[1];
    expect(Number(pen)).toBeGreaterThanOrEqual(0.7);
    expect(columnEm(7)).toBeGreaterThanOrEqual(5.9);
  });

  it("sizes the gaps of the live badge in em, so that it fits the result column on a small screen", () => {
    const landscape =
      /@media \(aspect-ratio >= 1\), \(min-width: 700px\) \{[\s\S]*?\n\}\n/.exec(tvCss)?.[0] ?? "";
    const badge = /\.live-badge \{[^}]*margin-left: ([\d.]+)em;[^}]*padding: 0 ([\d.]+)em;/.exec(
      landscape,
    );
    expect(badge, "live badge rule in em").not.toBeNull();
    // 0.5 em each fits "12:10 live" in the 5.9 em result column at 640x360; less leaves it cramped.
    expect(Number(badge![1])).toBeGreaterThanOrEqual(0.4);
    expect(Number(badge![2])).toBeGreaterThanOrEqual(0.4);
  });

  it("leaves the team names their width with a little to spare", () => {
    // A 12-character name ("FC Example 3") needs 5.8 em in a team cell at 1920x1080 (padding
    // included). A longer one wraps to a second line before it ends in an ellipsis.
    const fixed = nrEm(2) + [2, 3, 4, 7].reduce((sum, nth) => sum + columnEm(nth), 0);
    expect((TABLE_EM - fixed) / 2).toBeGreaterThanOrEqual(5.8 + 0.2);
  });

  it("sizes the number column from the digits of the highest match number", () => {
    expect(defaultDigits()).toBe(2);
    // "99" needs 1.75 em, "150" 2.33 em: each digit 0.575 em and the cell padding 0.6 em.
    expect(nrEm(1)).toBeGreaterThanOrEqual(1.17);
    expect(nrEm(2)).toBeGreaterThanOrEqual(1.75);
    expect(nrEm(3)).toBeGreaterThanOrEqual(2.32);
    expect(nrEm(3) - nrEm(2)).toBeCloseTo(nrEm(2) - nrEm(1), 5);
  });

  it("counts the digits of the highest match number of the plan", () => {
    const withNumbers = (...numbers: number[]) => numbers.map((number) => ({ number, field: 1 }));
    expect(columnOptions(withNumbers(1, 9)).numberDigits).toBe(1);
    expect(columnOptions(withNumbers(5, 99, 12)).numberDigits).toBe(2);
    expect(columnOptions(withNumbers(99, 100)).numberDigits).toBe(3);
    expect(columnOptions(withNumbers(150, 3)).numberDigits).toBe(3);
    expect(columnOptions([]).numberDigits).toBe(1);
  });

  it("keeps a group or stage label whole in the group column, in a smaller type", () => {
    // Widths in the table type (em): "Gruppe A" 3.95, "Finalrunde" 4.61. The cell padding takes
    // 0.6 em of the column.
    const room = columnEm(4) - 0.6;
    const scaleOf = (selector: string) =>
      Number(new RegExp(`${selector} \\{[^}]*font-size: ([\\d.]+)em;`).exec(tvCss)?.[1]);
    const short = scaleOf("td:nth-child\\(4\\) \\.clamp");
    const long = scaleOf("td:nth-child\\(4\\) \\.long-label");
    expect(short).toBeGreaterThanOrEqual(0.8);
    expect(room).toBeGreaterThanOrEqual(3.95 * short + 0.1);
    expect(long).toBeGreaterThanOrEqual(0.7);
    expect(long).toBeLessThan(short);
    expect(room).toBeGreaterThanOrEqual(4.61 * long + 0.1);
  });

  it("gives each narrow column the width of its longest content, padding included", () => {
    // Widths measured at 1920x1080: "17:11" 3.05, header "Feld" 1.27.
    const padding = Number(/th \{[^}]*padding: [\d.]+em ([\d.]+)em;/.exec(tvCss)?.[1]);
    expect(padding).toBeLessThanOrEqual(0.3);
    expect(columnEm(2)).toBeGreaterThanOrEqual(3.1);
    expect(columnEm(3)).toBeGreaterThanOrEqual(1.35);
  });
});

describe("tv full view: open matches line", () => {
  const hint = /\.tv-open-hint \{([^}]*)\}/.exec(tvCss)?.[1] ?? "";

  it("stays on one line, as calm text below the type size of the table", () => {
    expect(hint).toMatch(/white-space: nowrap;/);
    expect(hint).toMatch(/text-overflow: ellipsis;/);
    const em = Number(/font-size: ([\d.]+)em/.exec(hint)?.[1]);
    // The table type is 1.4 em of the body type at its smallest.
    expect(em).toBeLessThan(1.4);
    expect(hint).toMatch(/color: var\(--ink-2\);/);
  });
});

describe("tv full view: card and columns", () => {
  it("takes the plan room from the inner card height less both paddings", () => {
    const raw = {
      clientWidth: 1600,
      clientHeight: 1000,
      rect: { top: 100, bottom: 1110 },
      paddingTop: "10px",
      paddingBottom: "60px",
    };
    expect(cardBox(raw)).toEqual({
      width: 1600,
      height: 1000,
      rect: { top: 100, bottom: 1110 },
      padding: { top: 10, bottom: 60 },
      room: 930,
    });
  });

  it("splits the shown matches into two columns, the first one the longer", () => {
    const matches = Array.from({ length: 12 }, (_, i) => i);
    expect(columnMatches(matches, 2, 3)).toEqual({
      left: [2, 3, 4],
      right: [5, 6, 7],
    });
    expect(columnMatches(matches, 8, 5)).toEqual({
      left: [8, 9],
      right: [10, 11],
    });
    expect(columnMatches(matches, 9, "all")).toEqual({
      left: [9, 10],
      right: [11],
    });
    expect(columnMatches(matches, 11, "all")).toEqual({
      left: [11],
      right: [],
    });
  });

  it("hides the field column for one field and keeps the penalty text below", () => {
    expect(
      columnOptions([
        { field: 1, number: 1 },
        { field: 1, number: 2 },
      ]),
    ).toEqual({
      short: true,
      hideField: true,
      penaltyBelow: true,
      numberDigits: 1,
    });
    expect(
      columnOptions([
        { field: 1, number: 1 },
        { field: 2, number: 2 },
      ]).hideField,
    ).toBe(false);
  });
});

/** A fake page: the card, the window and the rows that the last draw produced. */
function fakePage() {
  const state = {
    card: {
      clientWidth: 1600,
      clientHeight: 1000,
      rect: { top: 100, bottom: 1110 },
      paddingTop: "10px",
      paddingBottom: "60px",
    },
    screen: 1080,
    portrait: false,
    rowPx: 40,
    drawn: [] as { from: number; perColumn: number | "all"; rows: number }[],
  };
  const page = {
    readCard: () => state.card,
    screen: () => state.screen,
    portrait: () => state.portrait,
    draw: (from: number, layout: { perColumn: number | "all"; rows: number }) => {
      state.drawn.push({
        from,
        perColumn: layout.perColumn,
        rows: layout.rows,
      });
    },
    readRows: () => {
      const rows = state.drawn.at(-1)?.rows ?? 0;
      const top = state.card.rect.top + 10;
      return {
        tables: [{ top, bottom: top + (rows + 1) * state.rowPx }],
        header: [{ height: state.rowPx }],
        body: [{ height: state.rowPx }],
      };
    },
  };
  return { state, page };
}

/** `count` matches, the first `finished` final, the one at `live` live, the rest scheduled. */
const snapshotOf = (count: number, finished: number, live: number | null, version = 1) => ({
  version,
  matches: Array.from({ length: count }, (_, i) => ({
    field: 1 + (i % 2),
    status: i < finished ? "final" : i === live ? "live" : "scheduled",
  })),
});

describe("tv full view: layout of the page", () => {
  it("draws once per layout key and again for a new version, window height or card size", () => {
    const { state, page } = fakePage();
    const gate = layoutGate();
    const snapshot = snapshotOf(36, 10, 12);
    const render = (next = snapshot, force = false) =>
      layoutFull({ gate, snapshot: next, force, page });
    render();
    expect(state.drawn).toHaveLength(1);
    render();
    expect(state.drawn).toHaveLength(1);
    render({ ...snapshot, version: 2 });
    expect(state.drawn).toHaveLength(2);
    state.screen = 1000;
    render({ ...snapshot, version: 2 });
    expect(state.drawn).toHaveLength(3);
    state.card = { ...state.card, clientHeight: 900 };
    render({ ...snapshot, version: 2 });
    expect(state.drawn).toHaveLength(4);
    render({ ...snapshot, version: 2 }, true);
    expect(state.drawn).toHaveLength(5);
  });

  it("fits the rows into the card less its padding on both sides", () => {
    const { state, page } = fakePage();
    layoutFull({
      gate: layoutGate(),
      snapshot: snapshotOf(60, 10, 12),
      force: false,
      page,
    });
    // 1000 px inner height less 10 px and 60 px padding leaves 930 px.
    expect(state.drawn[0]).toMatchObject({
      perColumn: Math.floor(930 / (MIN_ROW * 1080)) - 1,
    });
  });

  it("counts the card padding at both ends when it checks the fit", () => {
    const { state, page } = fakePage();
    const estimate = page.readRows;
    // The first draw ends at the outer edge of the card: inside the card box, 60 px into the
    // bottom padding.
    page.readRows = () =>
      state.drawn.length === 1
        ? { ...estimate(), tables: [{ top: 110, bottom: state.card.rect.bottom }] }
        : estimate();
    layoutFull({ gate: layoutGate(), snapshot: snapshotOf(60, 10, 12), force: false, page });
    expect(state.drawn).toHaveLength(2);
  });

  it("keeps the live match in view when an unplayed match sits far before it", () => {
    for (const [count, live] of [
      [60, 45],
      [28, 20],
    ] as const) {
      const { state, page } = fakePage();
      state.rowPx = 60;
      const snapshot = snapshotOf(count, 3, live);
      layoutFull({ gate: layoutGate(), snapshot, force: false, page });
      const { from, perColumn } = state.drawn.at(-1)!;
      expect(from).toBeLessThanOrEqual(live);
      expect(from + Number(perColumn) * 2).toBeGreaterThan(live);
    }
  });

  it("gives more rows again when late fonts make the rows shorter", () => {
    const { state, page } = fakePage();
    state.rowPx = 78;
    const gate = layoutGate();
    const snapshot = snapshotOf(60, 10, 12);
    layoutFull({ gate, snapshot, force: false, page });
    const tall = state.drawn.at(-1)!;
    expect(state.drawn).toHaveLength(2);
    state.drawn.length = 0;
    state.rowPx = 40;
    layoutFull({ gate, snapshot, force: true, page });
    expect(state.drawn).toHaveLength(1);
    expect(state.drawn[0]!.perColumn).toBe(Math.floor(930 / (MIN_ROW * 1080)) - 1);
    expect(state.drawn[0]!.perColumn).toBeGreaterThan(Number(tall.perColumn));
  });

  it("registers one debounced resize listener and one late-fonts layout", async () => {
    vi.useFakeTimers();
    const listeners: { type: string; listener: () => void }[] = [];
    let finish: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const renders: (boolean | undefined)[] = [];
    listenFull({
      target: {
        addEventListener: (type, listener) => listeners.push({ type, listener }),
      },
      fonts: { status: "loading", ready },
      render: (force) => renders.push(force),
      delay: 150,
    });
    expect(listeners.map((entry) => entry.type)).toEqual(["resize"]);
    for (let i = 0; i < 10; i += 1) listeners[0]!.listener();
    vi.advanceTimersByTime(150);
    expect(renders).toEqual([undefined]);
    finish();
    await ready;
    await Promise.resolve();
    expect(renders).toEqual([undefined, true]);
  });
});

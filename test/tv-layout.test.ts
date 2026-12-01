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

/** Width of the table of the full view in its own em, measured at 1920x1080 with two fields. */
const TABLE_EM = 34.88;
/** Width in em of the fixed column `nth` of the full view (`th:nth-child(nth)`). */
const columnEm = (nth: number) =>
  Number(new RegExp(`th:nth-child\\(${nth}\\) \\{\\s*width: calc\\(([\\d.]+)em`).exec(tvCss)?.[1]);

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

  it("starts four matches before the anchor when the columns are tall", () => {
    expect(windowStart({ first: 10, last: 10 }, "all")).toBe(6);
    expect(windowStart({ first: 10, last: 10 }, 12)).toBe(6);
    expect(windowStart({ first: 2, last: 2 }, 12)).toBe(0);
  });

  it("keeps the anchor inside the window at any column height", () => {
    for (const perColumn of [1, 2, 3, 4, 8, 12]) {
      const from = windowStart({ first: 20, last: 20 }, perColumn);
      expect(from).toBeLessThanOrEqual(20);
      expect(from + perColumn * 2).toBeGreaterThan(20);
    }
  });

  it("keeps two live matches in the window at one, two and three rows per column", () => {
    const span = anchorSpan(withLive(28, [20, 21]));
    expect(windowStart(span, 1)).toBe(20);
    expect(windowStart(span, 2)).toBe(18);
    expect(windowStart(span, 3)).toBe(16);
    for (const perColumn of [1, 2, 3, 4, 8]) {
      const from = windowStart(span, perColumn);
      expect(from).toBeLessThanOrEqual(20);
      expect(from + perColumn * 2).toBeGreaterThan(21);
    }
  });

  it("shows fewer matches before the first live one so that the last live one fits", () => {
    const span = anchorSpan(withLive(40, [20, 23]));
    expect(windowStart(span, 2)).toBe(20);
    expect(windowStart(span, 3)).toBe(18);
  });

  it("keeps the newest live match in view when the live matches are too far apart", () => {
    // Match 3 and match 41 of 60, the first one a match that nobody finished.
    const far = anchorSpan(withLive(60, [2, 40]));
    expect(far).toEqual({ first: 2, last: 40 });
    for (const perColumn of [1, 2, 6, 11, 16]) {
      const from = windowStart(far, perColumn);
      expect(from + perColumn * 2).toBe(41);
    }
    // Live matches that the window just holds: both stay, with fewer matches before them.
    expect(windowStart(anchorSpan(withLive(40, [20, 23])), 2)).toBe(20);
    expect(windowStart(anchorSpan(withLive(40, [20, 24])), 2)).toBe(21);
    expect(windowStart(anchorSpan(withLive(40, [20, 24])), 3)).toBe(19);
  });

  it("shows a live last match with the matches before it", () => {
    const span = anchorSpan(withLive(28, [27]));
    expect(span).toEqual({ first: 27, last: 27 });
    expect(windowStart(span, 1)).toBe(26);
    expect(windowStart(span, 3)).toBe(23);
    expect(windowStart(span, "all")).toBe(23);
  });

  it("draws the live match on a card that holds one row per column", () => {
    const { last } = plan({ room: 60, matchCount: 40, anchor: 20, rowPx: 90 });
    expect(last.perColumn).toBe(1);
    expect(last.from).toBeLessThanOrEqual(20);
    expect(last.from + last.perColumn * 2).toBeGreaterThan(20);
  });

  it("starts a portrait plan near the live match and shows the whole rest of the plan", () => {
    const delayed = matches(60, (i) => (i < 15 ? "final" : i === 45 ? "live" : "scheduled"));
    const drawn: { from: number; rows: number }[] = [];
    settleFull({
      matchCount: delayed.length,
      span: anchorSpan(delayed),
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
    expect(drawn).toEqual([{ from: 41, rows: 19 }]);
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
    const landscape = /@media \(aspect-ratio >= 1\) \{[\s\S]*?\n\}\n/.exec(tvCss)?.[0] ?? "";
    expect(landscape).toMatch(
      /\.live-badge \{[^}]*margin-left: [\d.]+em;[^}]*padding: 0 [\d.]+em;/,
    );
  });

  it("leaves most of the table width to the team names", () => {
    const fixed = [1, 2, 3, 4, 7].reduce((sum, nth) => sum + columnEm(nth), 0);
    expect((TABLE_EM - fixed) / 2).toBeGreaterThanOrEqual(9.05);
  });

  it("gives each narrow column the width of its longest content, padding included", () => {
    // Widths measured at 1920x1080: "99" 1.7, "17:11" 3.05, header "Feld" 1.27, "Gruppe A" 4.4.
    const padding = Number(/th \{[^}]*padding: [\d.]+em ([\d.]+)em;/.exec(tvCss)?.[1]);
    expect(padding).toBeLessThanOrEqual(0.3);
    expect(columnEm(1)).toBeGreaterThanOrEqual(1.75);
    expect(columnEm(2)).toBeGreaterThanOrEqual(3.1);
    expect(columnEm(3)).toBeGreaterThanOrEqual(1.35);
    expect(columnEm(4)).toBeGreaterThanOrEqual(4.6);
  });
});

describe("tv full view: open matches line", () => {
  const hint = /\.tv-open-hint \{([^}]*)\}/.exec(tvCss)?.[1] ?? "";

  it("stays on one line, as calm text below the type size of the table", () => {
    expect(hint).toMatch(/white-space: nowrap;/);
    expect(hint).toMatch(/text-overflow: ellipsis;/);
    const vh = Number(/font-size: min\(([\d.]+)vh/.exec(hint)?.[1]);
    expect(vh).toBeLessThanOrEqual(2.5);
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
    expect(columnOptions([{ field: 1 }, { field: 1 }])).toEqual({
      short: true,
      hideField: true,
      penaltyBelow: true,
    });
    expect(columnOptions([{ field: 1 }, { field: 2 }]).hideField).toBe(false);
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

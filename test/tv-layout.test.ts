import { describe, expect, it } from "vitest";
import { scoreParts } from "../public/js/score.js";
import {
  afterFonts,
  anchorIndex,
  cardBox,
  columnMatches,
  columnOptions,
  debounce,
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

const tvJs = css(
  import.meta.glob<string>("../public/js/tv.js", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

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
  const measure = ({ limit, matchCount }: { limit: number; matchCount: number }) =>
    fullLayout({
      room: input.room,
      screen: input.screen ?? 1080,
      matchCount,
      portrait: false,
      limit,
    });
  settleFull({
    matchCount: input.matchCount,
    anchor: input.anchor,
    limit: Infinity,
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
    Array.from({ length: count }, (_, index) => ({ status: status(index) }));

  it("anchors on the first live match, else the first match that is not final", () => {
    const delayed = matches(60, (i) => (i < 15 ? "final" : i === 45 ? "live" : "scheduled"));
    expect(anchorIndex(delayed)).toBe(45);
    expect(anchorIndex(matches(60, (i) => (i < 15 ? "final" : "scheduled")))).toBe(15);
    expect(anchorIndex(matches(10, () => "final"))).toBe(10);
    expect(anchorIndex([])).toBe(0);
  });

  it("starts four matches before the anchor when the columns are tall", () => {
    expect(windowStart(10, "all")).toBe(6);
    expect(windowStart(10, 12)).toBe(6);
    expect(windowStart(2, 12)).toBe(0);
  });

  it("keeps the anchor inside the window at any column height", () => {
    for (const perColumn of [1, 2, 3, 4, 8, 12]) {
      const from = windowStart(20, perColumn);
      expect(from).toBeLessThanOrEqual(20);
      expect(from + perColumn * 2).toBeGreaterThan(20);
    }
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
      anchor: anchorIndex(delayed),
      limit: Infinity,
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
});

describe("tv full view: card fit, key, fonts and resize", () => {
  const card = { top: 100, bottom: 1000 };
  const padding = { top: 20, bottom: 30 };

  it("measures what the tables use of the card content", () => {
    const none = { header: [], body: [] };
    expect(tableUse([{ bottom: 500 }, { bottom: 960 }], card, padding, none)).toEqual({
      used: 840,
      room: 850,
      header: 0,
      tallest: 0,
    });
    const rows = {
      header: [{ height: 40 }],
      body: [{ height: 60 }, { height: 78 }],
    };
    expect(tableUse([{ bottom: 500 }], card, padding, rows)).toMatchObject({
      header: 40,
      tallest: 78,
    });
    const over = tableUse([{ bottom: 990 }], card, padding, none);
    expect(over.used).toBeGreaterThan(over.room);
    expect(tableUse([], card, padding, none).used).toBe(0);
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
    gate.drawn("a", 12);
    expect(gate.needsDraw("a", false)).toBe(false);
    expect(gate.needsDraw("a", true)).toBe(true);
    expect(gate.needsDraw("b", false)).toBe(true);
  });

  it("starts a forced render at the rows of the last draw and any other at no cap", () => {
    const gate = layoutGate();
    expect(gate.startLimit(true)).toBe(Infinity);
    gate.drawn("a", 9);
    expect(gate.startLimit(true)).toBe(9);
    expect(gate.startLimit(false)).toBe(Infinity);
    gate.drawn("b", "all");
    expect(gate.startLimit(true)).toBe(Infinity);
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
        tables: [{ bottom: top + (rows + 1) * state.rowPx }],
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

  it("starts the layout after late fonts at the rows of the last result", () => {
    const { state, page } = fakePage();
    state.rowPx = 78;
    const gate = layoutGate();
    const snapshot = snapshotOf(60, 10, 12);
    layoutFull({ gate, snapshot, force: false, page });
    const settled = state.drawn.at(-1)!;
    expect(state.drawn).toHaveLength(2);
    expect(state.drawn[0]!.perColumn).toBeGreaterThan(Number(settled.perColumn));
    state.drawn.length = 0;
    layoutFull({ gate, snapshot, force: true, page });
    expect(state.drawn).toEqual([settled]);
    state.drawn.length = 0;
    layoutFull({
      gate,
      snapshot: { ...snapshot, version: 2 },
      force: false,
      page,
    });
    expect(state.drawn[0]!.perColumn).toBeGreaterThan(Number(settled.perColumn));
  });

  it("registers one debounced resize listener and one late-fonts layout", async () => {
    const listeners: { type: string; listener: () => void }[] = [];
    const queue: { run: () => void; id: number }[] = [];
    let nextId = 0;
    const timers = {
      setTimeout: (run: () => void) => {
        queue.push({ run, id: ++nextId });
        return nextId;
      },
      clearTimeout: (id: unknown) => {
        const at = queue.findIndex((entry) => entry.id === id);
        if (at >= 0) queue.splice(at, 1);
      },
    };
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
      timers,
    });
    expect(listeners.map((entry) => entry.type)).toEqual(["resize"]);
    for (let i = 0; i < 10; i += 1) listeners[0]!.listener();
    queue[0]!.run();
    expect(renders).toEqual([undefined]);
    finish();
    await ready;
    await Promise.resolve();
    expect(renders).toEqual([undefined, true]);
  });
});

describe("tv full view: page wiring", () => {
  // tv.js needs a page: only the call sites are read from its source.
  it("lays out through layoutFull and listens only through listenFull", () => {
    expect(tvJs).toMatch(/layoutFull\(\{ gate, snapshot, force, page \}\)/);
    expect(tvJs).toMatch(/listenFull\(\{[^}]*target: window[^}]*fonts: document\.fonts/);
    expect(tvJs).not.toMatch(/addEventListener\("resize"/);
  });
});

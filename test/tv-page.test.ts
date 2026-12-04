import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { MIN_ROW } from "../public/js/tv-layout.js";

// tv.js runs as a module against a small fake page: a document with the card of the full view,
// a window, the fonts and a layout model that gives every drawn row its height. The live
// connection is replaced, so a test hands the page new snapshots itself.

const live = vi.hoisted(() => ({
  onSnapshot: (_snapshot: unknown): void => {
    throw new Error("the page did not connect");
  },
}));

vi.mock("../public/js/live.js", () => ({
  connectLive: (options: { onSnapshot: (snapshot: unknown) => void }) => {
    live.onSnapshot = options.onSnapshot;
  },
}));

type Box = { top: number; bottom: number; height: number };

/** The page whose layout `getBoundingClientRect` reads. */
let current: FakeTv;

/** The least of a DOM element that core.js, views.js and tv.js use. */
class FakeNode {
  children: FakeNode[] = [];
  attrs: Record<string, string> = {};
  textContent = "";
  hidden = false;
  clientWidth = 0;
  clientHeight = 0;
  readonly props: Record<string, string> = {};
  readonly style = {
    setProperty: (name: string, value: string) => {
      this.props[name] = value;
    },
    getPropertyValue: (name: string) => this.props[name] ?? "",
  };
  constructor(readonly tag: string) {}
  append(...nodes: FakeNode[]) {
    this.children.push(...nodes);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  addEventListener() {}
  get classList() {
    return { contains: (name: string) => this.classes().includes(name) };
  }
  classes() {
    return (this.attrs.class ?? "").split(" ").filter(Boolean);
  }
  /** One part of a selector: `tag`, `.class` or `[data-slot="name"]`. */
  is(part: string) {
    if (part.startsWith(".")) return this.classes().includes(part.slice(1));
    const slot = /^\[data-slot="(.+)"\]$/.exec(part);
    if (slot) return this.attrs["data-slot"] === slot[1];
    return this.tag === part;
  }
  /** Descendants that match a selector of parts joined by spaces ("tbody tr"). */
  querySelectorAll(selector: string): FakeNode[] {
    const parts = selector.trim().split(/\s+/);
    const found: FakeNode[] = [];
    const walk = (node: FakeNode, ancestors: FakeNode[]) => {
      for (const child of node.children) {
        let part = parts.length - 2;
        for (const ancestor of ancestors.toReversed()) {
          if (part >= 0 && ancestor.is(parts[part]!)) part -= 1;
        }
        if (child.is(parts.at(-1)!) && part < 0) found.push(child);
        walk(child, [...ancestors, child]);
      }
    };
    walk(this, []);
    return found;
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getBoundingClientRect(): Box {
    const box = current.layout().get(this);
    if (!box) throw new Error(`no box for ${this.tag}`);
    return box;
  }
}

const CARD_TOP = 100;
const PADDING = { top: 10, bottom: 60 };
/** Height of the line that names open matches before the window, unless a test sets another. */
const HINT_PX = 30;

type Sizes = {
  card: { width: number; height: number };
  window: { width: number; height: number };
};

/**
 * The full TV page: body, card and schedule slot, the window and the fonts. Rows are as tall as
 * `--tv-row` asks, or as their content needs (`rowPx`), whichever is more.
 */
class FakeTv {
  readonly body = new FakeNode("body");
  readonly card = new FakeNode("section");
  readonly slot = new FakeNode("div");
  /** The line "ca. 15 Min. hinter dem Plan" of the page header. */
  readonly behind = new FakeNode("p");
  readonly listeners: (() => void)[] = [];
  readonly window: { innerWidth: number; innerHeight: number };
  rowPx: number;
  /** The height of the body row of a match, by match number; else `rowPx`. */
  rowPxOf: ((matchNumber: number) => number) | null = null;
  hintPx = HINT_PX;
  draws = 0;
  finishFonts: () => void = () => {};
  readonly fonts: { status: string; ready: Promise<void> };

  constructor(sizes: Sizes, rowPx: number, fontsLoading: boolean) {
    this.rowPx = rowPx;
    this.body.attrs.class = "tv tv-full";
    this.card.attrs.class = "tv-panel tv-plan";
    this.slot.attrs["data-slot"] = "schedule";
    this.behind.attrs["data-slot"] = "behind";
    this.behind.hidden = true;
    this.body.append(this.behind, this.card);
    this.card.append(this.slot);
    const replace = this.slot.replaceChildren.bind(this.slot);
    this.slot.replaceChildren = () => {
      this.draws += 1;
      replace();
    };
    this.window = { innerWidth: 0, innerHeight: 0 };
    this.size(sizes);
    const ready = new Promise<void>((resolve) => {
      this.finishFonts = resolve;
    });
    this.fonts = { status: fontsLoading ? "loading" : "loaded", ready };
  }

  size({ card, window }: Sizes) {
    this.card.clientWidth = card.width;
    this.card.clientHeight = card.height;
    this.window.innerWidth = window.width;
    this.window.innerHeight = window.height;
  }

  /** Boxes of the card, the hint line, the columns, the tables and their rows. */
  layout() {
    const boxes = new Map<FakeNode, Box>();
    const place = (node: FakeNode, top: number, height: number) =>
      boxes.set(node, { top, bottom: top + height, height });
    place(this.card, CARD_TOP, this.card.clientHeight);
    let y = CARD_TOP + PADDING.top;
    for (const child of this.slot.children) {
      if (child.is(".tv-open-hint")) {
        place(child, y, this.hintPx);
        y += this.hintPx;
        continue;
      }
      const row = parseFloat(child.style.getPropertyValue("--tv-row")) || 0;
      let bottom = y;
      for (const table of child.querySelectorAll("table")) {
        let top = y;
        for (const section of table.children) {
          const start = top;
          for (const tr of section.children) {
            const own =
              this.rowPxOf && section.tag === "tbody"
                ? this.rowPxOf(Number(tr.children[0]!.textContent))
                : this.rowPx;
            const height = Math.max(row, own);
            place(tr, top, height);
            top += height;
          }
          place(section, start, top - start);
        }
        place(table, y, top - y);
        bottom = Math.max(bottom, top);
      }
      place(child, y, bottom - y);
      y = bottom;
    }
    return boxes;
  }

  /** Bottom of the card content: what the tables must stay above. */
  contentBottom() {
    return CARD_TOP + this.card.clientHeight - PADDING.bottom;
  }

  columns() {
    return this.slot.querySelector(".tv-columns")!;
  }

  /** Match numbers of each drawn table, in order. */
  numbers() {
    return this.columns()
      .querySelectorAll("table")
      .map((table) =>
        table.querySelectorAll("tbody tr").map((tr) => Number(tr.children[0]!.textContent)),
      );
  }

  hint() {
    return this.slot.querySelector(".tv-open-hint")?.textContent ?? null;
  }

  tablesBottom() {
    return Math.max(
      ...this.columns()
        .querySelectorAll("table")
        .map((t) => t.getBoundingClientRect().bottom),
    );
  }

  resize(sizes: Sizes) {
    this.size(sizes);
    for (const listener of this.listeners) listener();
  }
}

/** Two fields, the matches before the first live one final except `open`, the rest scheduled. */
function planSnapshot(input: {
  count: number;
  live: number[];
  open?: number[];
  fields?: number;
  version?: number;
  penaltiesAt?: number;
  /** Matches before this index are final; the first live match by default. */
  finished?: number;
}) {
  const finished = input.finished ?? Math.min(input.count, ...input.live);
  const status = (i: number) =>
    input.live.includes(i)
      ? "live"
      : input.open?.includes(i) || i >= finished
        ? "scheduled"
        : "final";
  return {
    version: input.version ?? 1,
    tournament: { name: "Example Cup", date: "2026-11-30", venue: null, sponsor: null },
    teams: [
      { id: "a", name: "FC Example", shortName: null },
      { id: "b", name: "SV Sample", shortName: null },
    ],
    groups: [{ id: "ga", name: "A" }],
    stages: [],
    matches: Array.from({ length: input.count }, (_, i) => ({
      id: `m${i + 1}`,
      number: i + 1,
      groupId: "ga",
      field: input.fields === 1 ? 1 : 1 + (i % 2),
      scheduledAt: "2026-11-30T14:15",
      status: status(i),
      home: { kind: "team", teamId: "a" },
      away: { kind: "team", teamId: "b" },
      score: status(i) === "scheduled" ? null : { home: 2, away: 2 },
      penalties: i === input.penaltiesAt ? { home: 4, away: 3 } : null,
    })),
  };
}

const TV_1080: Sizes = {
  card: { width: 1600, height: 1000 },
  window: { width: 1920, height: 1080 },
};

/** Loads tv.js on a fresh fake page. Rows need `rowPx` for their content. */
async function openTv(input: {
  snapshot: ReturnType<typeof planSnapshot>;
  sizes?: Sizes;
  rowPx?: number;
  rowPxOf?: (matchNumber: number) => number;
  hintPx?: number;
  fontsLoading?: boolean;
  portrait?: boolean;
  locale?: "de" | "en";
  /** The device's clock; the real one by default. */
  now?: Date;
}) {
  vi.useFakeTimers(input.now ? { now: input.now } : undefined);
  vi.resetModules();
  const page = new FakeTv(input.sizes ?? TV_1080, input.rowPx ?? 40, input.fontsLoading ?? false);
  page.rowPxOf = input.rowPxOf ?? null;
  page.hintPx = input.hintPx ?? HINT_PX;
  current = page;
  const locale = input.locale ?? "de";
  const ui = uiCatalogJson(locale);
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", { pathname: "/t/example-cup/tv" });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("getComputedStyle", (node: FakeNode) =>
    node === page.card
      ? { paddingTop: `${PADDING.top}px`, paddingBottom: `${PADDING.bottom}px` }
      : { paddingTop: "0px", paddingBottom: "0px" },
  );
  vi.stubGlobal("window", {
    get innerWidth() {
      return page.window.innerWidth;
    },
    get innerHeight() {
      return page.window.innerHeight;
    },
    // `portrait` is a phone: a narrow portrait window. The portrait TV query never matches here.
    matchMedia: (query: string) => ({
      matches: query.includes("max-width") ? (input.portrait ?? false) : false,
    }),
    addEventListener: (type: string, listener: () => void) => {
      if (type === "resize") page.listeners.push(listener);
    },
  });
  vi.stubGlobal("document", {
    body: page.body,
    fonts: page.fonts,
    visibilityState: "visible",
    getElementById: (id: string) => {
      if (id === "turnierwand-ui") return { textContent: `{"locale":"${locale}","ui":${ui}}` };
      if (id === "turnierwand-snapshot") return { textContent: JSON.stringify(input.snapshot) };
      return null;
    },
    querySelector: (selector: string) => page.body.querySelector(selector),
    querySelectorAll: (selector: string) => page.body.querySelectorAll(selector),
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => Object.assign(new FakeNode("#text"), { textContent: text }),
    addEventListener: () => {},
  });
  await import("../public/js/tv.js");
  return page;
}

/** Rows per column at the smallest row height for a card room and a window height. */
const rowsAtMinimum = (room: number, screen: number) => Math.floor(room / (MIN_ROW * screen)) - 1;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("tv full page: columns", () => {
  it("fills the card with two columns that start four matches before the live one", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [12] }) });
    // 1000 px card less 10 + 60 px padding on a 1080 px window: 16 rows per column.
    expect(rowsAtMinimum(930, 1080)).toBe(16);
    expect(page.draws).toBe(1);
    expect(page.numbers()).toEqual([range(9, 24), range(25, 40)]);
    expect(page.columns().props).toEqual({
      "--tv-columns": "2",
      "--tv-rows": "16",
      "--tv-row": "54px",
    });
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
  });

  it("sizes the rows from the card height and the window height", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [12] }),
      sizes: { card: { width: 1200, height: 600 }, window: { width: 1400, height: 700 } },
      rowPx: 30,
    });
    // 530 px room on a 700 px window: 14 rows per column, each 530 / 15 px.
    expect(rowsAtMinimum(530, 700)).toBe(14);
    expect(page.draws).toBe(1);
    expect(page.numbers()).toEqual([range(9, 22), range(23, 36)]);
    expect(page.columns().props).toEqual({
      "--tv-columns": "2",
      "--tv-rows": "14",
      "--tv-row": "35px",
    });
  });

  it("hides the field column for one field and puts the penalty text below the live badge", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 20, live: [6], fields: 1, penaltiesAt: 6 }),
    });
    const table = page.columns().querySelector("table")!;
    expect(table.attrs.class).toBe("schedule no-field");
    const liveRow = page
      .columns()
      .querySelectorAll("tbody tr")
      .find((tr) => tr.is(".live"))!;
    const cell = liveRow.children.at(-1)!;
    expect(cell.is(".score-cell")).toBe(true);
    expect(cell.children.map((child) => child.attrs.class ?? `text ${child.textContent}`)).toEqual([
      "text 2:2",
      "live-badge",
      "text  ",
      "score-pen",
    ]);
    expect(cell.children.at(-1)!.textContent).toBe("(4:3 n. N.)");
  });

  it("sizes the number column of both tables from the highest match number", async () => {
    for (const [count, digits] of [
      [9, "1"],
      [99, "2"],
      [100, "3"],
      [150, "3"],
    ] as const) {
      const page = await openTv({ snapshot: planSnapshot({ count, live: [3] }) });
      const wraps = page.columns().querySelectorAll(".table-wrap");
      expect(wraps.length, `${count} matches`).toBe(2);
      expect(
        wraps.map((wrap) => wrap.props["--nr-digits"]),
        `${count} matches`,
      ).toEqual([digits, digits]);
    }
  });

  it("shows the field column when the matches use two fields", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 20, live: [6] }) });
    expect(page.columns().querySelector("table")!.attrs.class).toBe("schedule");
  });

  it("keeps both live matches of two fields in a card that holds two rows per column", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 28, live: [20, 21] }),
      sizes: { card: { width: 1600, height: 255 }, window: { width: 1920, height: 1080 } },
    });
    expect(rowsAtMinimum(185, 1080)).toBe(2);
    expect(page.numbers()).toEqual([
      [21, 22],
      [23, 24],
    ]);
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
  });
});

describe("tv full page: layout passes", () => {
  it("draws fewer, taller rows when names need two lines", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [12] }), rowPx: 78 });
    // 16 rows of 78 px overflow; (930 - 78) / 78 gives 10 rows per column.
    expect(page.draws).toBe(2);
    expect(page.numbers()).toEqual([range(9, 18), range(19, 28)]);
    expect(page.columns().props["--tv-row"]).toBe("84px");
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
  });

  it("lays out once more after late fonts and gives shorter rows more rows again", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [12] }),
      rowPx: 78,
      fontsLoading: true,
    });
    expect(page.numbers()[0]).toHaveLength(10);
    const before = page.draws;
    page.rowPx = 40;
    page.finishFonts();
    await page.fonts.ready;
    await Promise.resolve();
    expect(page.draws).toBe(before + 1);
    expect(page.numbers()).toEqual([range(9, 24), range(25, 40)]);
    await Promise.resolve();
    // Every timer due now; the minute tick of the expected times repeats for ever.
    vi.runOnlyPendingTimers();
    expect(page.draws).toBe(before + 1);
  });
});

describe("tv full page: updates", () => {
  it("lays out again once a resize has rested for the delay, and not for the same size", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [12] }) });
    const taller: Sizes = {
      card: { width: 1600, height: 1100 },
      window: { width: 1920, height: 1200 },
    };
    page.resize(taller);
    page.resize(taller);
    page.resize(taller);
    vi.advanceTimersByTime(149);
    expect(page.draws).toBe(1);
    vi.advanceTimersByTime(1);
    expect(page.draws).toBe(2);
    // 1030 px room on a 1200 px window: 16 rows of 1030 / 17 px.
    expect(page.columns().props).toEqual({
      "--tv-columns": "2",
      "--tv-rows": "16",
      "--tv-row": "60px",
    });
    page.resize(taller);
    vi.advanceTimersByTime(150);
    expect(page.draws).toBe(2);
  });

  it("keeps the plan for an equal snapshot and lays it out again for a changed one", async () => {
    const snapshot = planSnapshot({ count: 60, live: [12] });
    const page = await openTv({ snapshot });
    live.onSnapshot(structuredClone(snapshot));
    expect(page.draws).toBe(1);
    live.onSnapshot(planSnapshot({ count: 60, live: [30], version: 2 }));
    expect(page.draws).toBe(2);
    expect(page.numbers()[0]![0]).toBe(27);
  });
});

describe("tv full page: open matches before the window", () => {
  it("names a delayed match above the columns and keeps the tables in the card", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [45], open: [20] }) });
    expect(page.hint()).toBe("Noch offen: Spiel 21");
    expect(page.numbers()[0]![0]).toBe(42);
    const hint = page.slot.querySelector(".tv-open-hint")!.getBoundingClientRect();
    expect(hint.bottom).toBeLessThanOrEqual(page.columns().getBoundingClientRect().top);
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
    expect(page.columns().props["--tv-row"]).toBe(`${Math.floor((930 - HINT_PX) / 11)}px`);
  });

  it("names three open matches and counts the rest", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [45], open: [20, 22, 24, 26] }),
    });
    expect(page.hint()).toBe("Noch offen: Spiele 21, 23, 25 +1");
  });

  it("shows no hint when every match before the window is final", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [45] }) });
    expect(page.hint()).toBeNull();
    expect(page.slot.children).toHaveLength(1);
  });
});

describe("tv full page: live matches far apart", () => {
  const far = () => planSnapshot({ count: 60, live: [2, 40], finished: 40 });

  it("keeps the newest live match in view and names the earlier live one in the hint", async () => {
    const page = await openTv({ snapshot: far() });
    expect(page.numbers().flat(2)).toEqual(expect.arrayContaining(range(41, 45)));
    expect(page.numbers().flat(2)).not.toContain(3);
    expect(page.hint()).toBe("Noch offen: Spiel 3 (läuft)");
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
  });

  it("says the same in English", async () => {
    const page = await openTv({ snapshot: far(), locale: "en" });
    expect(page.hint()).toBe("Still open: match 3 (live)");
  });

  it("names a live match before the open ones", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [2, 40], finished: 40, open: [4, 6, 8] }),
    });
    expect(page.hint()).toBe("Noch offen: Spiele 3 (läuft), 5, 7 +1");
  });

  it("shows both live matches of two fields side by side, without a hint", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [20, 21] }) });
    expect(page.numbers().flat(2)).toEqual(expect.arrayContaining([21, 22]));
    expect(page.hint()).toBeNull();
  });

  it("shows a live last match at the end of the plan", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [59] }) });
    expect(page.numbers().flat(2).at(-1)).toBe(60);
    expect(page.hint()).toBeNull();
  });

  it("shows the last matches of a finished plan", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [] }) });
    expect(page.numbers()).toEqual([range(57, 58), range(59, 60)]);
    expect(page.hint()).toBeNull();
  });
});

describe("tv full page: hint wording in English", () => {
  it("names one match and several", async () => {
    const one = await openTv({
      snapshot: planSnapshot({ count: 60, live: [45], open: [20] }),
      locale: "en",
    });
    expect(one.hint()).toBe("Still open: match 21");
    const many = await openTv({
      snapshot: planSnapshot({ count: 60, live: [45], open: [20, 22, 24, 26] }),
      locale: "en",
    });
    expect(many.hint()).toBe("Still open: matches 21, 23, 25 +1");
  });
});

describe("tv full page: portrait window", () => {
  it("shows every match from four before the live one, at natural row height, below the hint", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [45], open: [20] }),
      sizes: { card: { width: 380, height: 700 }, window: { width: 390, height: 844 } },
      portrait: true,
    });
    expect(page.numbers()).toEqual([range(42, 51), range(52, 60)]);
    expect(page.columns().props).toEqual({ "--tv-columns": "2" });
    expect(page.hint()).toBe("Noch offen: Spiel 21");
    expect(page.draws).toBe(1);
  });
});

describe("tv full page: portrait window with two live matches", () => {
  it("starts before the first live match and scrolls to the rest", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [10, 50], finished: 10 }),
      sizes: { card: { width: 380, height: 700 }, window: { width: 390, height: 844 } },
      portrait: true,
    });
    expect(page.numbers()).toEqual([range(7, 33), range(34, 60)]);
    expect(page.hint()).toBeNull();
  });
});

describe("tv full page: the first shown match", () => {
  it("is not named in the hint when it is open itself", async () => {
    const page = await openTv({ snapshot: planSnapshot({ count: 60, live: [45], open: [41] }) });
    expect(page.numbers()[0]![0]).toBe(42);
    expect(page.hint()).toBeNull();
  });
});

describe("tv full page: hint and tall rows together", () => {
  it("shares the card height between the hint, the header and rows of two lines", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [20], open: [3] }),
      rowPx: 82,
    });
    expect(page.hint()).toBe("Noch offen: Spiel 4");
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
    // 16 rows overflow; the line above the tables took 30 px; (900 - 82) / 82 gives 9 rows.
    expect(page.draws).toBe(3);
    expect(page.numbers().map((column) => column.length)).toEqual([9, 9]);
  });

  it("sizes the rows by the tallest one when only some rows need two lines", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [20] }),
      rowPxOf: (number) => (number === 46 ? 90 : 40),
    });
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
    // The one row of 90 px decides: (930 - 54) / 90 gives 9 rows, whatever the other rows need.
    expect(page.numbers()).toEqual([range(17, 25), range(26, 34)]);
  });

  it("absorbs a hint that is taller than expected", async () => {
    const page = await openTv({
      snapshot: planSnapshot({ count: 60, live: [45], open: [20] }),
      hintPx: 70,
    });
    expect(page.hint()).toBe("Noch offen: Spiel 21");
    expect(page.tablesBottom()).toBeLessThanOrEqual(page.contentBottom());
    expect(page.numbers()[0]![0]).toBe(42);
  });
});

describe("tv full page: a late tournament", () => {
  /** One field, 12-minute slots from 09:00: match 7 kicked off at 10:27, 15 minutes late. */
  function lateSnapshot() {
    const base = planSnapshot({ count: 20, live: [6], fields: 1 });
    const slot = (i: number) => {
      const minutes = 9 * 60 + 12 * i;
      const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
      return `2027-01-09T${hh}:${String(minutes % 60).padStart(2, "0")}`;
    };
    return {
      ...base,
      tournament: { ...base.tournament, timezone: "Europe/Vienna", showExpectedTimes: true },
      stages: [{ id: "s", matchMinutes: 10, pauseMinutes: 2, fields: 1 }],
      matches: base.matches.map((m, i) => ({
        ...m,
        stageId: "s",
        scheduledAt: slot(i),
        startedAt: i === 6 ? "2027-01-09T10:27" : null,
        finishedAt: null,
      })),
    };
  }
  const viennaAt = (time: string) => new Date(`2027-01-09T${time}:00+01:00`);
  const expected = (page: FakeTv) =>
    page.slot.querySelectorAll(".expected").map((n) => n.textContent);

  it("shows the expected times next to the plan and how far the plan is behind", async () => {
    const page = await openTv({ snapshot: lateSnapshot() as never, now: viennaAt("10:28") });
    expect(expected(page).slice(0, 2)).toEqual(["voraussichtlich 10:40", "voraussichtlich 10:55"]);
    expect(page.slot.querySelectorAll(".planned")[0]?.textContent).toBe("10:24");
    expect(page.behind.hidden).toBe(false);
    expect(page.behind.textContent).toBe("ca. 15 Min. hinter dem Plan");
  });

  it("moves the expected times once a minute while the late match runs on", async () => {
    const page = await openTv({ snapshot: lateSnapshot() as never, now: viennaAt("10:28") });
    vi.setSystemTime(viennaAt("10:44"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expected(page)[0]).toBe("voraussichtlich 10:50");
  });

  it("shows only the plan when expected times are off", async () => {
    const snapshot = lateSnapshot();
    const off = { ...snapshot, tournament: { ...snapshot.tournament, showExpectedTimes: false } };
    const page = await openTv({ snapshot: off as never, now: viennaAt("10:28") });
    expect(expected(page)).toEqual([]);
    expect(page.behind.hidden).toBe(true);
  });
});

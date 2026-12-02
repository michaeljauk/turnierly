import { describe, expect, it, vi } from "vitest";
import {
  overviewCounts,
  nextStep,
  type OverviewSnapshot,
  setupChecklist,
} from "../public/js/detail/overview-model.js";
import {
  defaultStep,
  parseDirection,
  resolveStep,
  stepHref,
} from "../public/js/detail/structure.js";
import { createAdvance, createAutosave, wizardPosition } from "../public/js/detail/wizard-flow.js";
import { MARK_INK, markIcon } from "../src/pages/brand-icon";
import { tabTitle } from "../src/pages/tab-title";
import { call, setUpCup, signInAs } from "./helpers/api";

/** The organiser page in the current layout and in the three layout prototypes. */

/** The static tab icon as the Worker serves it from `public/`. */
const [favicon] = Object.values(
  import.meta.glob<string>("../public/favicon.svg", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

async function page(path: string, cookie?: string) {
  const res = await call(path, cookie ? { cookie } : {});
  return { res, html: await res.text() };
}

/** The page data block the browser module reads. */
function pageData(html: string): { slug: string; direction: string } {
  const match = /<script type="application\/json" id="turnierwand-page">(.*?)<\/script>/s.exec(
    html,
  );
  if (!match?.[1]) throw new Error("no page data");
  return JSON.parse(match[1]) as { slug: string; direction: string };
}

describe("direction parameter", () => {
  it("is the current layout when absent or unknown", () => {
    for (const value of [undefined, null, "", "d", "A", "current", "__proto__", "toString"]) {
      expect(parseDirection(value)).toBe("current");
    }
  });

  it("names each prototype", () => {
    expect(["a", "b", "c"].map(parseDirection)).toEqual(["a", "b", "c"]);
  });

  it("opens the overview first only in direction c", () => {
    expect(defaultStep("current")).toBe("settings");
    expect(defaultStep("a")).toBe("settings");
    expect(defaultStep("b")).toBe("settings");
    expect(defaultStep("c")).toBe("home");
    expect(resolveStep(undefined, "c")).toBe("home");
    expect(resolveStep("home", "a")).toBe("settings");
    expect(resolveStep("results", "c")).toBe("results");
    expect(resolveStep("nonsense", "b")).toBe("settings");
  });

  it("keeps the direction, language and colour preview in step links", () => {
    const location = {
      pathname: "/admin/t/cup",
      search: "?step=settings&direction=b&lang=en&primary=4169e1",
    };
    const next = new URL(stepHref(location, "teams"), "https://x.invalid");
    expect(next.pathname).toBe("/admin/t/cup");
    expect(Object.fromEntries(next.searchParams)).toEqual({
      step: "teams",
      direction: "b",
      lang: "en",
      primary: "4169e1",
    });
    expect(stepHref({ pathname: "/admin/t/cup", search: "?step=teams&direction=c" }, "home")).toBe(
      "/admin/t/cup?direction=c",
    );
  });
});

describe("organiser page frame per direction", () => {
  it("renders the tab row without a direction and for an unknown one", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "frame-cup");
    for (const query of ["", "&direction=zz"]) {
      const { html } = await page(`/admin/t/frame-cup?step=teams${query}`, cookie);
      expect(pageData(html).direction).toBe("current");
      expect(html.match(/data-step="/g)).toHaveLength(10);
      expect(html).not.toContain("/css/detail.css");
      expect(html).not.toContain('data-slot="detail-nav"');
    }
  });

  it("renders the prototype frame with its style sheet and hands the direction to the page", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "proto-cup");
    for (const direction of ["a", "b", "c"]) {
      const { res, html } = await page(`/admin/t/proto-cup?direction=${direction}`, cookie);
      expect(res.status).toBe(200);
      expect(pageData(html).direction).toBe(direction);
      expect(html).toContain('href="/css/detail.css"');
      expect(html).toContain('data-slot="detail-nav"');
      expect(html).toContain(`direction-${direction}`);
    }
    const overview = await page("/admin/t/proto-cup?direction=c", cookie);
    expect(overview.html).toContain('data-step-current="home"');
    const wizard = await page("/admin/t/proto-cup?direction=b", cookie);
    expect(wizard.html).toContain('data-step-current="settings"');
  });
});

describe("tab title and icon", () => {
  it("names the tournament and the product in the organiser tab", async () => {
    expect(tabTitle("Hallencup")).toBe("Hallencup · turnierwand");
    expect(tabTitle()).toBe("turnierwand");
    const { cookie } = await signInAs();
    await setUpCup(cookie, "title-cup");
    const detail = await page("/admin/t/title-cup", cookie);
    expect(detail.html).toContain("<title>FC Example Cup title-cup · turnierwand</title>");
    const list = await page("/admin", cookie);
    expect(list.html).toContain("<title>turnierwand</title>");
  });

  it("links the 1:0 mark as svg with a 32 px png fallback", async () => {
    const plain = await page("/login");
    expect(plain.html).toContain('rel="icon" href="/favicon.svg" type="image/svg+xml"');
    expect(plain.html).toContain(
      'rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png"',
    );
    const club = await page("/login?primary=4169e1");
    expect(club.html).toContain('href="/icon.svg?p=4169e1"');
  });

  it("serves the mark in the club colour and the static mark in ink", async () => {
    const res = await call("/icon.svg?p=4169e1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    const svg = await res.text();
    expect(svg).toBe(markIcon("#4169e1"));
    expect(svg).toContain('<rect x="1" y="5" width="30" height="22" rx="4" fill="#4169e1"/>');
    expect((await call("/icon.svg")).status).toBe(404);
    expect((await call("/icon.svg?p=4169e1%22")).status).toBe(404);
    expect(favicon).toBe(markIcon(MARK_INK));
  });
});

describe("setup assistant rules", () => {
  it("counts the setup steps and leads from the last one to the tournament day", () => {
    expect(wizardPosition("settings")).toEqual({
      number: 1,
      total: 5,
      previous: null,
      next: "teams",
      last: false,
    });
    expect(wizardPosition("finals")).toMatchObject({
      number: 5,
      previous: "schedule",
      next: "helpers",
      last: true,
    });
    expect(wizardPosition("results")).toBeNull();
  });

  it("goes on only after the save worked", async () => {
    const go = vi.fn();
    expect(await createAdvance({ save: async () => false, go })()).toBe(false);
    expect(go).not.toHaveBeenCalled();
    expect(await createAdvance({ save: async () => true, go })()).toBe(true);
    expect(go).toHaveBeenCalledOnce();
  });

  /** An autosave with timers the test runs by hand. */
  function autosaveWith(answers: boolean[]) {
    const timers: (() => void)[] = [];
    const save = vi.fn(async () => answers.shift() ?? true);
    const autosave = createAutosave({
      save,
      delayMs: 800,
      setTimer: (run) => timers.push(run),
      clearTimer: () => timers.splice(0),
    });
    return { autosave, save, timers };
  }

  it("saves once after a burst of changes", async () => {
    const { autosave, save, timers } = autosaveWith([true]);
    autosave.changed();
    autosave.changed();
    autosave.changed();
    expect(save).not.toHaveBeenCalled();
    expect(autosave.pending()).toBe(true);
    for (const run of timers.splice(0)) run();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(autosave.pending()).toBe(false);
  });

  it("saves a pending change at once on flush and keeps a refused one pending", async () => {
    const { autosave, save, timers } = autosaveWith([false, true]);
    autosave.changed();
    expect(await autosave.flush()).toBe(false);
    expect(timers).toHaveLength(0);
    expect(autosave.pending()).toBe(true);
    expect(await autosave.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(await autosave.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("tournament overview", () => {
  const snap = (o: Partial<OverviewSnapshot["state"]> & { visibility?: string }) =>
    ({
      visibility: o.visibility ?? "draft",
      state: { teams: o.teams ?? [], groups: o.groups ?? [], matches: o.matches ?? [] },
      groups: [],
      helperLinks: [{ revokedAt: null }, { revokedAt: "2027-01-09T08:00:00Z" }],
    }) satisfies OverviewSnapshot;

  it("offers the first missing part of the setup, then publishing, then the results", () => {
    const steps = [
      snap({}),
      snap({ teams: [1] }),
      snap({ teams: [1], groups: [1] }),
      snap({ teams: [1], groups: [1], matches: [{ groupId: "A" }] }),
      snap({ teams: [1], groups: [1], matches: [{ groupId: "A" }], visibility: "public" }),
    ].map((s) => nextStep(overviewCounts(s)));
    expect(steps).toEqual(["teams", "groups", "schedule", "publish", "results"]);
  });

  it("counts played, live and final round matches and the active helper links", () => {
    const counts = overviewCounts(
      snap({
        teams: [1, 2],
        groups: [1],
        matches: [
          { groupId: "A", status: "final" },
          { groupId: "A", status: "live" },
          { groupId: null, status: "scheduled" },
        ],
      }),
    );
    expect(counts).toMatchObject({ matches: 3, played: 1, live: 1, finalsMatches: 1 });
    expect(counts.helperLinks).toBe(1);
    expect(setupChecklist(counts).map((item) => item.done)).toEqual([true, true, true, true, true]);
  });
});

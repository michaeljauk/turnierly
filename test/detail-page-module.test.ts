import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The organiser page module against a small fake page with the network in the test's hands.
 * Each test drives the page like a person and reads what it drew.
 */

const live = vi.hoisted(() => ({}) as { onSnapshot?: (snapshot: unknown) => void });
vi.mock("../public/js/live.js", () => ({
  connectLive: (options: { onSnapshot: (snapshot: unknown) => void }) => {
    live.onSnapshot = options.onSnapshot;
    return live;
  },
}));

const SLUG = "cup";

function snapshotOf(teams: number) {
  const list = Array.from({ length: teams }, (_, i) => ({
    id: `t${i + 1}`,
    name: `FC Team ${i + 1}`,
  }));
  return {
    version: 10,
    updatedAt: "2027-01-09T09:00:00Z",
    tournament: {
      slug: SLUG,
      name: "FC Example Cup",
      date: "2027-01-09",
      venue: null,
      timezone: "Europe/Vienna",
      sponsor: null,
      hideRanking: false,
    },
    teams: list,
    stages: [],
    groups: [],
    matches: [],
    visibility: "draft",
    state: {
      teams: list,
      stages: [],
      groups: [],
      matches: [],
      settings: {
        points: { win: 3, draw: 1, loss: 0 },
        tiebreakOrder: ["points", "goalDifference", "lots"],
        timezone: "Europe/Vienna",
        startAt: "2027-01-09T09:00",
      },
    },
    issues: [],
    conflicts: [],
    helperLinks: [],
    publishMissing: [],
  };
}

/**
 * A public tournament on its day: four teams in one group on two fields, match 1 played,
 * match 2 running at 1:0 on field 2, match 3 next on the free field 1, match 4 waits behind match 2.
 */
function daySnapshot() {
  const base = snapshotOf(4);
  const team = (n: number) => ({ kind: "team", teamId: `t${n}` });
  const match = (number: number, status: string, home: number, away: number) => ({
    id: `m${number}`,
    number,
    stageId: "groups",
    groupId: "ga",
    round: 1,
    field: 2 - (number % 2),
    scheduledAt: `2027-01-09T${number <= 2 ? "09:00" : "09:15"}`,
    status,
    home: team(home),
    away: team(away),
    score: status === "scheduled" ? null : { home: status === "final" ? 2 : 1, away: 0 },
    penalties: null,
    needsPenalties: false,
    decides: null,
  });
  const matches = [
    match(1, "final", 1, 2),
    match(2, "live", 3, 4),
    match(3, "scheduled", 1, 3),
    match(4, "scheduled", 2, 4),
  ];
  const group = { id: "ga", name: "Gruppe A", table: { rows: [] }, shootout: null };
  return {
    ...base,
    visibility: "public",
    groups: [group],
    matches,
    state: { ...base.state, groups: [group], matches },
  };
}

class FakeFormData {
  private readonly values = new Map<string, string>();
  constructor(form: FakeNode) {
    for (const node of form.find((n) => n.attrs.name !== undefined)) {
      const name = node.attrs.name as string;
      if (node.attrs.type === "checkbox") {
        if (node.checked) this.values.set(name, "on");
      } else this.values.set(name, node.value);
    }
  }
  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
}

type Sent = Record<string, unknown> & { type: string };

async function openAdmin(options: {
  step?: string;
  match?: string;
  teams?: number;
  day?: boolean;
  /** Changes the day snapshot before the page opens, for example to make the tournament a draft. */
  change?: (snapshot: ReturnType<typeof daySnapshot>) => void;
}) {
  vi.resetModules();
  let version = 10;
  const sent: Sent[] = [];
  const snapshot = options.day ? daySnapshot() : snapshotOf(options.teams ?? 0);
  if (options.day) options.change?.(snapshot as ReturnType<typeof daySnapshot>);
  FakeNode.focused = null;
  vi.stubGlobal("fetch", async (path: string, init: { body?: string }) => {
    const reply = (status: number, body: unknown) => ({ status, json: async () => body });
    if (path.endsWith("/commands")) {
      sent.push(JSON.parse(init.body ?? "{}") as Sent);
      version += 1;
      return reply(200, { ok: true, version });
    }
    return reply(200, { ...snapshot, version });
  });
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: {
      "turnierwand-snapshot": snapshot,
      "turnierwand-page": { slug: SLUG, role: "admin" },
    },
  });
  const search = new URLSearchParams();
  if (options.step) search.set("step", options.step);
  if (options.match) search.set("match", options.match);
  const pushed: string[] = [];
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("FormData", FakeFormData);
  const where = { pathname: `/admin/t/${SLUG}`, search: `?${search.toString()}` };
  const listeners: Record<string, () => void> = {};
  vi.stubGlobal("location", where);
  vi.stubGlobal("history", {
    pushState: (_: unknown, __: string, url: string) => pushed.push(url),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: () => void) => {
      listeners[type] = listener;
    },
  });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", page);
  await import("../public/js/admin.js");
  const step = page.slot("step");
  const nav = page.slot("detail-nav");
  const linkIn = (root: FakeNode, text: string) =>
    root.find((n) => n.tag === "a" && n.text() === text)[0];
  return {
    sent,
    pushed,
    step,
    nav,
    status: page.slot("visibility"),
    linkIn,
    focused: () => FakeNode.focused,
    /** A change from another device: the next version of the snapshot, edited by the test. */
    liveChange: (edit: (next: ReturnType<typeof daySnapshot>) => void) => {
      const next = structuredClone(snapshot) as ReturnType<typeof daySnapshot>;
      next.version += 1;
      edit(next);
      live.onSnapshot?.(next);
    },
    /** The browser's back or forward button: the address changes, then popstate fires. */
    goToAddress: (query: string) => {
      where.search = query;
      listeners.popstate?.();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("settings step", () => {
  it("shows the tournament state as one badge without the date", async () => {
    const page = await openAdmin({ step: "settings" });
    expect(page.status.text()).toBe("Entwurf, noch nicht öffentlich");
  });

  it("folds the rarely changed settings into a plain fold, not a box in the card", async () => {
    const page = await openAdmin({ step: "settings" });
    const fold = page.step.find((n) => n.tag === "details" && n.attrs.class === "advanced");
    expect(fold).toHaveLength(1);
    expect(fold[0]?.text()).toContain("Mehr Einstellungen");
  });

  it("moves a criterion through its row menu and leaves impossible moves out", async () => {
    const page = await openAdmin({ step: "settings" });
    const menuItems = (id: string) =>
      page.step
        .find((n) => n.attrs["data-criterion"] === id)[0]
        ?.find((n) => n.attrs.class === "row-menu-item")
        .map((n) => n.text());
    expect(menuItems("points")).toEqual(["Nach unten", "Entfernen"]);
    const down = page.step
      .find((n) => n.attrs["data-criterion"] === "points")[0]
      ?.find((n) => n.text() === "Nach unten")[0];
    await down?.fire("click");
    const order = page.step
      .find((n) => n.attrs["data-criterion"] !== undefined)
      .map((n) => n.attrs["data-criterion"]);
    expect(order).toEqual(["goalDifference", "points", "lots"]);
  });
});

describe("overview first", () => {
  it("opens on the overview with the next step as the main action", async () => {
    const page = await openAdmin({});
    expect(page.step.text()).toContain("Als Nächstes");
    expect(page.step.text()).toContain("Teams eintragen");
    expect(page.nav.children).toHaveLength(0);
  });

  it("names the share step Teilen and its active links", async () => {
    const page = await openAdmin({});
    const share = page.linkIn(page.step, "Teilen");
    expect(share?.attrs["data-step"]).toBe("helpers");
    expect(page.step.text()).toContain("Links aktiv: 0");
    expect(page.step.text()).not.toContain("Helferlinks");
  });

  it("opens the share step under its new name, headed Teilen", async () => {
    const page = await openAdmin({ step: "share" });
    expect(page.step.find((n) => n.tag === "h2")[0]?.text()).toBe("Teilen");
    expect(page.linkIn(page.nav, "Übersicht")).toBeDefined();
  });

  it("opens a step from the overview and offers the way back", async () => {
    const page = await openAdmin({});
    const action = page.step.find((n) => n.tag === "a" && n.text() === "Teams eintragen")[0];
    await action?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?step=teams");
    expect(page.step.text()).toContain("Teams");
    expect(page.linkIn(page.nav, "Übersicht")?.attrs.href).toBe("/admin/t/cup");
  });
});

describe("overview on the tournament day", () => {
  it("leads with the running match and the next one on the free field, each a link to its result entry", async () => {
    const page = await openAdmin({ day: true });
    const links = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] !== undefined);
    expect(links.map((a) => a.attrs.href)).toEqual([
      "/admin/t/cup?step=results&match=m2",
      "/admin/t/cup?step=results&match=m3",
    ]);
    expect(links[0]?.text()).toContain("FC Team 31:0FC Team 4");
    expect(page.linkIn(page.step, "Ergebnisse eintragen")).toBeUndefined();
  });

  it("opens the result entry of the tapped match: its row marked and its score field focused", async () => {
    const page = await openAdmin({ day: true });
    const running = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] === "m2")[0];
    await running?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?step=results&match=m2");
    const row = page.step.find((n) => n.tag === "tr" && n.attrs["data-match"] === "m2")[0];
    expect(row?.attrs.class).toBe("live focus");
    expect(page.focused()?.attrs.name).toBe("s-home");
    expect(page.focused()?.parent?.parent?.parent).toBe(row);
  });

  it("opens the results on the match of the address", async () => {
    const page = await openAdmin({ day: true, step: "results", match: "m2" });
    expect(page.focused()?.attrs.name).toBe("s-home");
  });

  it("keeps a running match of a draft tournament and offers publishing next to it", async () => {
    const page = await openAdmin({
      day: true,
      change: (snapshot) => {
        snapshot.visibility = "draft";
      },
    });
    const matchLinks = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] !== undefined);
    expect(matchLinks.map((a) => a.attrs["data-match"])).toEqual(["m2", "m3"]);
    const publish = page.step.find(
      (n) => n.attrs.class === "next-decision" && n.attrs["data-step"] === "publish",
    )[0];
    expect(publish?.text()).toContain("Veröffentlichen");
    await publish?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?step=publish");
  });

  it("shows a match whose teams are not decided as waiting, without a link", async () => {
    const page = await openAdmin({
      day: true,
      change: (snapshot) => {
        snapshot.matches[2] = { ...snapshot.matches[2], home: { kind: "matchWinner" } } as never;
      },
    });
    const links = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] !== undefined);
    expect(links.map((a) => a.attrs["data-match"])).toEqual(["m2"]);
    const [waiting] = page.step.find((n) => n.attrs.class === "next-waiting");
    expect(waiting?.text()).toContain("Wartet auf die Teams");
    expect(waiting?.find((n) => n.tag === "a")).toHaveLength(0);
  });

  it("puts the focus on the step when the match of the address cannot start yet", async () => {
    const page = await openAdmin({
      day: true,
      step: "results",
      match: "m3",
      change: (snapshot) => {
        snapshot.matches[2] = { ...snapshot.matches[2], home: { kind: "matchWinner" } } as never;
      },
    });
    expect(page.focused()).toBe(page.step);
  });

  it("opens the match that the browser's back button returns to: row marked and control focused", async () => {
    const page = await openAdmin({ day: true });
    page.goToAddress("?step=results&match=m3");
    const row = page.step.find((n) => n.tag === "tr" && n.attrs["data-match"] === "m3")[0];
    expect(row?.attrs.class).toBe("scheduled focus");
    expect(page.focused()?.text()).toBe("Anpfiff");
    expect(page.focused()?.parent?.parent).toBe(row);
  });

  it("finds the row of a match id with a quote in it", async () => {
    const id = 'm"3';
    const page = await openAdmin({
      day: true,
      change: (snapshot) => {
        snapshot.matches[2] = { ...snapshot.matches[2], id } as never;
      },
    });
    const link = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] === id)[0];
    await link?.fire("click");
    const row = page.step.find((n) => n.tag === "tr" && n.attrs["data-match"] === id)[0];
    expect(page.focused()?.text()).toBe("Anpfiff");
    expect(page.focused()?.parent?.parent).toBe(row);
  });

  it("keeps a typed score and the focus when another device changes a match", async () => {
    const page = await openAdmin({ day: true, step: "results", match: "m2" });
    const rowOf = (id: string) =>
      page.step.find((n) => n.tag === "tr" && n.attrs["data-match"] === id)[0];
    const home = rowOf("m2")?.find((n) => n.attrs.name === "s-home")[0];
    if (!home) throw new Error("no score field");
    home.value = "3";
    home.focus();
    page.liveChange((next) => {
      next.matches[3] = {
        ...next.matches[3],
        status: "live",
        score: { home: 1, away: 0 },
      } as never;
    });
    expect(rowOf("m4")?.attrs.class).toBe("live");
    expect(rowOf("m2")?.find((n) => n.attrs.name === "s-home")[0]).toBe(home);
    expect(home.value).toBe("3");
    expect(page.focused()).toBe(home);
  });

  it("keeps the focus on a next-match link of the overview when another device changes a match", async () => {
    const page = await openAdmin({ day: true });
    const linkTo = (id: string) =>
      page.step.find((n) => n.tag === "a" && n.attrs["data-match"] === id)[0];
    linkTo("m3")?.focus();
    page.liveChange((next) => {
      next.matches[3] = {
        ...next.matches[3],
        status: "live",
        score: { home: 1, away: 0 },
      } as never;
    });
    expect(page.focused()).toBe(linkTo("m3"));
    expect(page.focused()?.attrs["data-match"]).toBe("m3");
  });

  it("opens a scheduled match on its kick-off button", async () => {
    const page = await openAdmin({ day: true });
    const next = page.step.find((n) => n.tag === "a" && n.attrs["data-match"] === "m3")[0];
    await next?.fire("click");
    expect(page.focused()?.text()).toBe("Anpfiff");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The organiser page module against a small fake page with the network in the test's hands.
 * Each test drives the page like a person and reads what it drew.
 */

const live = vi.hoisted(() => ({}));
vi.mock("../public/js/live.js", () => ({ connectLive: () => live }));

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

async function openAdmin(options: { step?: string; teams?: number }) {
  vi.resetModules();
  let version = 10;
  const sent: Sent[] = [];
  const snapshot = snapshotOf(options.teams ?? 0);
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
  const pushed: string[] = [];
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("FormData", FakeFormData);
  vi.stubGlobal("location", { pathname: `/admin/t/${SLUG}`, search: `?${search.toString()}` });
  vi.stubGlobal("history", {
    pushState: (_: unknown, __: string, url: string) => pushed.push(url),
  });
  vi.stubGlobal("window", { addEventListener: () => {} });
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

  it("opens a step from the overview and offers the way back", async () => {
    const page = await openAdmin({});
    const action = page.step.find((n) => n.tag === "a" && n.text() === "Teams eintragen")[0];
    await action?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?step=teams");
    expect(page.step.text()).toContain("Teams");
    expect(page.linkIn(page.nav, "Übersicht")?.attrs.href).toBe("/admin/t/cup");
  });
});

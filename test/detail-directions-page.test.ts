import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The organiser page module in each layout prototype, against a small fake page with the network
 * in the test's hands. Each test drives the page like a person and reads what it drew.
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

async function openAdmin(options: { direction?: string; step?: string; teams?: number }) {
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
      "turnierwand-page": { slug: SLUG, role: "admin", direction: options.direction ?? "current" },
    },
  });
  const search = new URLSearchParams();
  if (options.step) search.set("step", options.step);
  if (options.direction) search.set("direction", options.direction);
  const pushed: string[] = [];
  const windowListeners = new Map<string, (event: object) => void>();
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("FormData", FakeFormData);
  vi.stubGlobal("location", { pathname: `/admin/t/${SLUG}`, search: `?${search.toString()}` });
  vi.stubGlobal("history", {
    pushState: (_: unknown, __: string, url: string) => pushed.push(url),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: (event: object) => void) =>
      windowListeners.set(type, listener),
  });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", page);
  await import("../public/js/admin.js");
  const step = page.slot("step");
  const nav = page.slot("detail-nav");
  const footer = page.slot("detail-footer");
  const linkIn = (root: FakeNode, text: string) =>
    root.find((n) => n.tag === "a" && n.text() === text)[0];
  return {
    sent,
    pushed,
    step,
    nav,
    footer,
    status: page.slot("visibility"),
    linkIn,
    form: () => step.find((n) => n.tag === "form")[0],
    control: (name: string) => step.find((n) => n.attrs.name === name)[0],
    /** The browser's question before the tab closes: true when the page asks to stay. */
    asksBeforeLeaving: () => {
      const prevent = vi.fn();
      windowListeners.get("beforeunload")?.({ preventDefault: prevent });
      return prevent.mock.calls.length > 0;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("current layout", () => {
  it("keeps the tab row page: no prototype navigation, the settings fold the rest away", async () => {
    const page = await openAdmin({});
    expect(page.step.text()).toContain("Erweitert");
    expect(page.nav.children).toHaveLength(0);
    expect(page.status.text()).toContain("9. Jänner 2027");
  });
});

describe("shared parts of the prototypes", () => {
  it("shows the tournament state as one badge without the date", async () => {
    const page = await openAdmin({ direction: "a" });
    expect(page.status.text()).toBe("Entwurf, noch nicht öffentlich");
  });

  it("moves a criterion through its row menu and leaves impossible moves out", async () => {
    const page = await openAdmin({ direction: "a" });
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

describe("direction a: two areas", () => {
  it("shows the setup steps numbered and the tournament day with the share step", async () => {
    const setup = await openAdmin({ direction: "a", step: "teams" });
    expect(setup.nav.text()).toContain("VorbereitenTurniertag");
    expect(setup.linkIn(setup.nav, "Teams")?.attrs["aria-current"]).toBe("step");
    expect(setup.linkIn(setup.nav, "Ergebnisse")).toBeUndefined();

    const day = await openAdmin({ direction: "a", step: "results" });
    for (const label of [
      "Teilen",
      "Ergebnisse",
      "Entscheidungen",
      "Veröffentlichen",
      "Protokoll",
    ]) {
      expect(day.linkIn(day.nav, label)).toBeDefined();
    }
    expect(day.linkIn(day.nav, "Einstellungen")).toBeUndefined();
  });

  it("opens the results when the organiser switches to the tournament day", async () => {
    const page = await openAdmin({ direction: "a", step: "settings" });
    await page.linkIn(page.nav, "Turniertag")?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?step=results&direction=a");
    expect(page.step.text()).toContain("Ergebnisse");
  });
});

describe("direction b: setup assistant", () => {
  it("counts the step and offers Weiter, without a save button on the settings", async () => {
    const page = await openAdmin({ direction: "b", step: "teams", teams: 2 });
    expect(page.nav.text()).toContain("Schritt 2 von 5: Teams");
    expect(page.linkIn(page.footer, "Zurück")?.attrs["data-step"]).toBe("settings");
    const settings = await openAdmin({ direction: "b" });
    expect(settings.step.find((n) => n.text() === "Speichern")).toHaveLength(0);
  });

  it("saves the changed settings on Weiter and then opens the teams", async () => {
    const page = await openAdmin({ direction: "b" });
    const name = page.control("name");
    if (!name) throw new Error("no name field");
    name.value = "FC Example Hallencup";
    await page.form()?.fire("input");
    expect(page.asksBeforeLeaving()).toBe(true);
    const next = page.footer.find((n) => n.attrs["data-action"] === "next")[0];
    await next?.fire("click");
    expect(page.sent.map((c) => c.type)).toEqual(["updateDetails"]);
    expect(page.sent[0]).toMatchObject({ name: "FC Example Hallencup" });
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?direction=b&step=teams");
    expect(page.asksBeforeLeaving()).toBe(false);
  });

  it("saves a change by itself after a short pause", async () => {
    vi.useFakeTimers();
    const page = await openAdmin({ direction: "b" });
    const venue = page.control("venue");
    if (!venue) throw new Error("no venue field");
    venue.value = "Sporthalle Example";
    await page.form()?.fire("change");
    expect(page.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.sent.map((c) => c.type)).toEqual(["updateDetails"]);
    expect(page.sent[0]).toMatchObject({ venue: "Sporthalle Example" });
    expect(page.pushed).toHaveLength(0);
  });
});

describe("direction c: overview first", () => {
  it("opens on the overview with the next step as the main action", async () => {
    const page = await openAdmin({ direction: "c" });
    expect(page.step.text()).toContain("Als Nächstes");
    expect(page.step.text()).toContain("Teams eintragen");
    expect(page.nav.children).toHaveLength(0);
  });

  it("opens a step from the overview and offers the way back", async () => {
    const page = await openAdmin({ direction: "c" });
    const action = page.step.find((n) => n.tag === "a" && n.text() === "Teams eintragen")[0];
    await action?.fire("click");
    expect(page.pushed.at(-1)).toBe("/admin/t/cup?direction=c&step=teams");
    expect(page.step.text()).toContain("Teams");
    expect(page.linkIn(page.nav, "Übersicht")?.attrs.href).toBe("/admin/t/cup?direction=c");
  });
});

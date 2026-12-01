import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The organiser page runs as a module against a small fake page, with the network in the test's
 * hands. Each test opens one step and drives it like a person: it reads the nodes the page drew
 * and fires their events.
 */

const live = vi.hoisted(() => ({}));
vi.mock("../public/js/live.js", () => ({ connectLive: () => live }));

const SLUG = "cup";
const team = (n: number) => ({ id: `t${n}`, name: `FC Team ${n}` });

interface Options {
  step: string;
  teams?: number;
  stages?: object[];
  groups?: object[];
  matches?: object[];
  publishMissing?: string[];
  auditEntries?: object[];
  helperLinks?: object[];
}

function snapshotOf(o: Options) {
  const teams = Array.from({ length: o.teams ?? 0 }, (_, i) => team(i + 1));
  const matches = o.matches ?? [];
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
    teams,
    stages: o.stages ?? [],
    groups: o.groups ?? [],
    matches,
    visibility: "draft",
    state: {
      teams,
      stages: o.stages ?? [],
      groups: o.groups ?? [],
      matches,
      settings: {
        points: { win: 3, draw: 1, loss: 0 },
        tiebreakOrder: ["points", "goalDifference", "lots"],
        timezone: "Europe/Vienna",
        startAt: "2027-01-09T09:00",
      },
    },
    issues: [],
    conflicts: [],
    helperLinks: o.helperLinks ?? [],
    publishMissing: o.publishMissing ?? [],
  };
}

class FakeFormData {
  private readonly values = new Map<string, string>();
  constructor(form: FakeNode) {
    for (const node of form.find((n) => n.attrs.name !== undefined)) {
      const name = node.attrs.name as string;
      if (node.attrs.type === "checkbox") {
        if (node.checked) this.values.set(name, "on");
      } else if (node.attrs.type === "radio") {
        if (node.checked) this.values.set(name, node.value);
      } else this.values.set(name, node.value);
    }
  }
  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
}

type Sent = Record<string, unknown> & { type: string };

async function openAdmin(options: Options) {
  vi.resetModules();
  const snapshot = snapshotOf(options);
  const sent: Sent[] = [];
  let version = snapshot.version;
  vi.stubGlobal("fetch", async (path: string, init: { method?: string; body?: string }) => {
    const reply = (body: unknown) => ({ status: 200, json: async () => body });
    if (path.endsWith("/commands")) {
      sent.push(JSON.parse(init.body ?? "{}") as Sent);
      version += 1;
      return reply({ ok: true, version });
    }
    if (path.includes("/audit")) return reply({ entries: options.auditEntries ?? [] });
    return reply({ ...snapshot, version });
  });
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: {
      "turnierwand-snapshot": snapshot,
      "turnierwand-page": { slug: SLUG, role: "admin" },
    },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("FormData", FakeFormData);
  vi.stubGlobal("location", { pathname: `/admin/t/${SLUG}`, search: `?step=${options.step}` });
  vi.stubGlobal("history", { pushState: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", page);
  await import("../public/js/admin.js");
  const step = page.slot("step");
  return {
    sent,
    step,
    button: (text: string) => step.find((n) => n.tag === "button" && n.text() === text)[0],
    control: (name: string) => step.find((n) => n.attrs.name === name),
    text: () => step.text(),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("groups step", () => {
  it("shows the group count and the distribution before anything is saved", async () => {
    const page = await openAdmin({ step: "groups", teams: 10 });
    const [count] = page.control("count");
    expect(count?.value).toBe("2");
    expect(page.text()).toContain("Wie viele Gruppen?");
    expect(page.text()).toContain("10 Teams in 2 Gruppen: 5, 5.");
    const boxes = page.step.find((n) => n.attrs.class === "group-box");
    expect(boxes.map((b) => b.find((n) => n.attrs.class === "chip").length)).toEqual([5, 5, 0]);
  });

  it("changes the summary and the boxes when the count changes", async () => {
    const page = await openAdmin({ step: "groups", teams: 10 });
    const [count] = page.control("count");
    if (!count) throw new Error("no count field");
    count.value = "3";
    await count.fire("change");
    expect(page.text()).toContain("Gruppen: ");
    expect(page.step.find((n) => n.attrs.class === "group-box")).toHaveLength(4);
  });

  it("saves the stage with the form's timing and then the groups when no stage exists yet", async () => {
    const page = await openAdmin({ step: "groups", teams: 4 });
    await page.button("Gruppen speichern")?.fire("click");
    expect(page.sent.map((c) => c.type)).toEqual(["setStages", "setGroups"]);
    expect(page.sent[0]).toMatchObject({
      stages: [{ id: "groups", kind: "group", matchMinutes: 12, pauseMinutes: 2, fields: 2 }],
    });
    const groups = page.sent[1]?.groups as { entrants: unknown[] }[];
    expect(groups).toHaveLength(1);
    expect(groups[0]?.entrants).toHaveLength(4);
  });
});

describe("final round step", () => {
  const groups = ["A", "B"].map((id) => ({
    id,
    stageId: "groups",
    name: `Gruppe ${id}`,
    entrants: [],
  }));
  const stage = {
    id: "groups",
    kind: "group",
    order: 1,
    matchMinutes: 12,
    pauseMinutes: 2,
    fields: 2,
  };
  const open = () => openAdmin({ step: "finals", teams: 6, stages: [stage], groups });

  /** The nodes that carry a field of the form, by the name of the control inside. */
  const shown = (page: Awaited<ReturnType<typeof open>>, name: string) => {
    const control = page.control(name)[0];
    if (!control) throw new Error(`no control ${name}`);
    // A field is hidden when the node that holds it or the control itself is hidden.
    const holders = page.step.find((n) => n.find((c) => c === control).length > 0 || n === control);
    return !holders.some((n) => n.hidden);
  };

  const choose = async (page: Awaited<ReturnType<typeof open>>, kind: string) => {
    for (const radio of page.control("kind")) radio.checked = radio.value === kind;
    await page.step.find((n) => n.tag === "form")[0]?.fire("change");
  };

  it("shows no field and the plain sentence for no final round", async () => {
    const page = await open();
    await choose(page, "none");
    for (const name of ["thirdPlace", "placementsBelow", "ranks", "groupCount", "matchMinutes"]) {
      expect(shown(page, name), name).toBe(false);
    }
    expect(page.text()).toContain("Nach der Gruppenphase folgen keine weiteren Spiele.");
  });

  it("shows the fields of the semifinals and the matches they make", async () => {
    const page = await open();
    await choose(page, "semifinal");
    expect(shown(page, "thirdPlace")).toBe(true);
    expect(shown(page, "placementsBelow")).toBe(true);
    expect(shown(page, "matchMinutes")).toBe(true);
    expect(shown(page, "ranks")).toBe(false);
    expect(page.text()).toContain("Halbfinale: 1. Gruppe A gegen 2. Gruppe B");
    expect(page.text()).toContain("Spiel um Platz 3.");
  });
});

describe("settings step", () => {
  it("folds the rare settings into Erweitert, closed, and offers the time zone as a select", async () => {
    const page = await openAdmin({ step: "settings", teams: 0 });
    const [advanced] = page.step.find((n) => n.tag === "details");
    expect(advanced?.open).toBe(false);
    expect(advanced?.text()).toContain("Erweitert");
    const inside = (name: string) => (advanced?.find((n) => n.attrs.name === name).length ?? 0) > 0;
    for (const name of ["timezone", "sponsorName", "sponsorLogo", "hideRanking"]) {
      expect(inside(name), name).toBe(true);
    }
    for (const name of ["name", "date", "time", "venue", "win", "draw", "loss"]) {
      expect(inside(name), name).toBe(false);
    }
    const zone = page.control("timezone")[0];
    expect(zone?.tag).toBe("select");
    expect(zone?.value).toBe("Europe/Vienna");
    expect(zone?.options.map((o) => o.attrs.value)).toContain("Europe/Berlin");
  });

  it("says the ranking hint in one short sentence", async () => {
    const page = await openAdmin({ step: "settings" });
    const hint = page.step.find(
      (n) => n.attrs.class === "hint" && n.text().startsWith("Für Nachwuchs"),
    )[0];
    expect(hint?.text().split(/[.!?]/).filter(Boolean)).toHaveLength(1);
  });
});

describe("publish step", () => {
  it("lists what is missing and keeps the publish button off", async () => {
    const page = await openAdmin({ step: "publish", publishMissing: ["teams", "plan"] });
    expect(page.text()).toContain("Vor dem Veröffentlichen fehlt noch:");
    expect(page.text()).toContain("Teams: Lege im Schritt Teams die Mannschaften an.");
    expect(page.text()).toContain("Spielplan: Lege im Schritt Gruppen");
    expect(page.button("Veröffentlichen")?.disabled).toBe(true);
  });

  it("offers the publish button when nothing is missing", async () => {
    const page = await openAdmin({ step: "publish", teams: 4 });
    expect(page.text()).not.toContain("fehlt noch");
    expect(page.button("Veröffentlichen")?.disabled).toBe(false);
  });
});

describe("activity step", () => {
  it("writes each entry as a sentence", async () => {
    const entry = {
      seq: 2,
      at: "2027-01-09T09:30:00Z",
      actor: { kind: "helper", linkId: "link-1" },
      type: "goal",
      subject: "m1",
      command: { type: "goal", matchId: "m1", side: "home", delta: 1 },
      after: { status: "live", score: { home: 1, away: 0 }, penalties: null },
    };
    const match = {
      id: "m1",
      number: 16,
      field: 1,
      home: { kind: "team", teamId: "t1" },
      away: { kind: "team", teamId: "t2" },
    };
    const page = await openAdmin({
      step: "audit",
      teams: 2,
      matches: [match],
      auditEntries: [entry],
      helperLinks: [
        { id: "link-1", label: "Feld 1", createdAt: "2027-01-09T08:00:00Z", revokedAt: null },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.step.text()).toContain("Helfer Feld 1: Tor für FC Team 1, Spiel 16, jetzt 1:0");
    expect(page.step.text()).not.toContain("goal");
  });
});

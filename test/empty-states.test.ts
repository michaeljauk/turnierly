import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyText } from "../public/js/empty-states.js";
import { messagesFor, uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * An empty list says the next step. While the tournament has no matches that is "Der Spielplan
 * folgt."; once it has a plan, "Gerade ist Pause." and "Kein Spiel mehr offen." are true again.
 */

const plan = messagesFor("de").ui.plan;
const KEYS = ["noLive", "noNext", "noResults", "noMatches", "rankingPending"] as const;

describe("empty text", () => {
  it("names the next step for every list while there are no matches", () => {
    for (const key of KEYS)
      expect(emptyText({ matches: [] }, key, plan)).toBe("Der Spielplan folgt.");
  });

  it("keeps the text of the list once a plan exists", () => {
    for (const key of KEYS) expect(emptyText({ matches: [{}] }, key, plan)).toBe(plan[key]);
  });
});

const live = vi.hoisted(() => ({}));
vi.mock("../public/js/live.js", () => ({ connectLive: () => live }));

/** Before a plan exists the room still lists every team as a shared first place. */
const SHARED_FIRST = [{ place: 1, teamId: "a", decidedBy: "points", shared: true }];

const snapshotWith = (matches: unknown[], rows: unknown[] = []) => ({
  version: 1,
  updatedAt: "2027-01-09T09:00:00Z",
  tournament: {
    name: "FC Example Cup",
    date: "2027-01-09",
    venue: null,
    sponsor: null,
    hideRanking: false,
    timezone: "Europe/Vienna",
  },
  teams: [],
  groups: [],
  stages: [],
  matches,
  live: [],
  next: [],
  recent: [],
  finalRanking: { rows, complete: false },
});

async function openPublicPlan(snapshot: unknown): Promise<FakeDocument> {
  vi.resetModules();
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: { "turnierwand-snapshot": snapshot },
    slotChildren: {},
  });
  const select = () => Object.assign(new FakeNode("select"), {});
  const filters = page.slot("filters");
  for (const name of ["group", "team"]) {
    const node = select();
    node.append(new FakeNode("option"));
    filters.elements[name] = node;
  }
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", {
    pathname: "/t/example-cup",
    search: "",
    origin: "https://example.test",
  });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("document", page);
  await import("../public/js/public.js");
  return page;
}

afterEach(() => vi.unstubAllGlobals());

describe("public plan without a plan", () => {
  it("says the schedule follows in every list", async () => {
    const page = await openPublicPlan(snapshotWith([]));
    for (const name of ["live", "next", "recent", "schedule"]) {
      expect(page.slot(name).text(), name).toBe("Der Spielplan folgt.");
    }
    expect(page.slot("tables").text()).toBe("Der Spielplan folgt.");
  });

  it("does not show a final ranking of shared first places before there is a plan", async () => {
    const page = await openPublicPlan(snapshotWith([], SHARED_FIRST));
    expect(page.slot("ranking").text()).toBe("Der Spielplan folgt.");
  });

  it("keeps the break text for a tournament that has a plan but no live match", async () => {
    const match = {
      id: "m1",
      number: 1,
      stageId: "groups",
      groupId: null,
      round: 1,
      field: 1,
      scheduledAt: "2027-01-09T09:10",
      status: "final",
      home: { kind: "placeholder", label: { key: "unknownTeam" } },
      away: { kind: "placeholder", label: { key: "unknownTeam" } },
      score: { home: 1, away: 0 },
      penalties: null,
    };
    const page = await openPublicPlan({ ...snapshotWith([match]), recent: ["m1"] });
    expect(page.slot("live").text()).toBe("Gerade ist Pause.");
    expect(page.slot("next").text()).toBe("Kein Spiel mehr offen.");
  });
});

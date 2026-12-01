import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { call, command, setUpCup, signInAs } from "./helpers/api";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * A helper link that does not work, on the server and on an open helper page. The page of a
 * revoked link and the page of a link that never existed are the same page with the same status.
 */

const ENDED = "Dieser Helferlink ist beendet. Frag die Turnierleitung nach dem neuen QR-Code.";

describe("helper link page for a link that does not work", () => {
  it("shows one page and one status for a revoked, an unknown and a malformed link", async () => {
    const { cookie } = await signInAs();
    const { token, linkId, version } = await setUpCup(cookie, "link-ended");
    await command(cookie, "link-ended", {
      type: "revokeHelperLink",
      expectedVersion: version,
      linkId,
    });
    const seen = await Promise.all(
      [token, "AAAAAAAAAAAAAAAAAAAAAA", "not-a-token"].map(async (value) => {
        const res = await call(`/h/${value}`);
        // The page text catalog travels in a JSON block; what the server rendered is the rest.
        const html = (await res.text()).replace(
          /<script type="application\/json" id="turnierwand-ui">.*?<\/script>/s,
          "",
        );
        return { status: res.status, html };
      }),
    );
    for (const { status, html } of seen) {
      expect(status).toBe(404);
      expect(html).toContain(ENDED);
      expect(html).not.toContain("helper.js");
    }
    expect(new Set(seen.map((s) => s.html)).size).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// The open helper page

const live = vi.hoisted(() => ({
  onStatus: (_state: string): void => {
    throw new Error("the page did not connect");
  },
  onSnapshot: (_snapshot: unknown): void => {
    throw new Error("the page did not connect");
  },
}));

vi.mock("../public/js/live.js", () => ({
  connectLive: (options: {
    onStatus: (state: string) => void;
    onSnapshot: (snapshot: unknown) => void;
  }) => {
    live.onStatus = options.onStatus;
    live.onSnapshot = options.onSnapshot;
    return { close: () => {} };
  },
}));

const team = (id: string) => ({ kind: "team", teamId: id });
const match = (n: number, status: string, field = 1) => ({
  id: `m${n}`,
  number: n,
  stageId: "groups",
  groupId: "A",
  round: 1,
  field,
  scheduledAt: `2027-01-09T09:${10 + n}`,
  status,
  home: team("a"),
  away: team("b"),
  score: status === "scheduled" ? null : { home: 0, away: 0 },
  penalties: null,
});

const SNAPSHOT = {
  version: 3,
  updatedAt: "2027-01-09T09:00:00Z",
  tournament: { name: "FC Example Cup", timezone: "Europe/Vienna" },
  teams: [
    { id: "a", name: "FC Alpha" },
    { id: "b", name: "FC Beta" },
  ],
  groups: [{ id: "A", name: "Gruppe A" }],
  stages: [],
  matches: [match(1, "live"), match(2, "scheduled")],
  live: ["m1"],
  next: ["m2"],
  recent: [],
};

async function openHelperPage(): Promise<FakeDocument> {
  vi.resetModules();
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: { "turnierwand-snapshot": SNAPSHOT },
    slotChildren: { "field-filter": [Object.assign(new FakeNode("option"), { value: "" })] },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", { pathname: "/h/AAAAAAAAAAAAAAAAAAAAAA", search: "" });
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("confirm", () => true);
  await import("../public/js/helper.js");
  return page;
}

afterEach(() => vi.unstubAllGlobals());

describe("open helper page whose link gets revoked", () => {
  const buttons = (page: FakeDocument) => page.slot("matches").querySelectorAll("button");

  it("works while the link is active", async () => {
    const page = await openHelperPage();
    expect(buttons(page).length).toBeGreaterThan(0);
    // A card offers some buttons only when they apply (undo, for one); the goal buttons work.
    expect(buttons(page).some((b) => b.text() === "+1" && !b.disabled)).toBe(true);
    expect(page.slot("notice").hidden).toBe(true);
  });

  it("turns every button off at once and shows the same message as the ended page", async () => {
    const page = await openHelperPage();
    live.onStatus("linkRevoked");
    expect(buttons(page).length).toBeGreaterThan(0);
    expect(buttons(page).every((b) => b.disabled)).toBe(true);
    expect(page.slot("notice").hidden).toBe(false);
    expect(page.slot("notice").text()).toBe(ENDED);
  });

  it("keeps the buttons off when a later snapshot redraws the cards", async () => {
    const page = await openHelperPage();
    live.onStatus("linkRevoked");
    live.onSnapshot({ ...SNAPSHOT, version: 4, matches: [match(1, "final"), match(2, "live")] });
    expect(buttons(page).every((b) => b.disabled)).toBe(true);
  });
});

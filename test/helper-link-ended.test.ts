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
  goneState: undefined as string | undefined,
  onStatus: (_state: string): void => {
    throw new Error("the page did not connect");
  },
  onSnapshot: (_snapshot: unknown): void => {
    throw new Error("the page did not connect");
  },
}));

vi.mock("../public/js/live.js", () => ({
  connectLive: (options: {
    goneState?: string;
    onStatus: (state: string) => void;
    onSnapshot: (snapshot: unknown) => void;
  }) => {
    live.goneState = options.goneState;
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

const windowEvents: Record<string, () => void> = {};

/** `stored`: what localStorage holds when the page opens, by key. */
async function openHelperPage(stored: Record<string, string> = {}): Promise<FakeDocument> {
  vi.resetModules();
  const storage = new Map(Object.entries(stored));
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: { "turnierwand-snapshot": SNAPSHOT },
    slotChildren: { "field-filter": [Object.assign(new FakeNode("option"), { value: "" })] },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", { pathname: "/h/AAAAAAAAAAAAAAAAAAAAAA", search: "" });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: () => void) => void (windowEvents[type] = listener),
  });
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

describe("open helper page that learns the link is gone", () => {
  const SLOTS = ["matches", "stuck", "not-sent"];
  const QUEUE_KEY = "turnierwand-queue-AAAAAAAA";
  const NOT_SENT_KEY = "turnierwand-not-sent-AAAAAAAA";
  const goal = (clientId: string, extra: object = {}, matchId = "m1") => ({
    clientId,
    command: { type: "goal", matchId, side: "home", delta: 1 },
    after: [],
    ...extra,
  });

  const allButtons = (page: FakeDocument) =>
    SLOTS.flatMap((name) => page.slot(name).querySelectorAll("button"));
  const answer = (status: number, code: string) =>
    vi.fn(async () => ({ status, json: async () => ({ ok: false, code }) }));

  /** A tap on "+1" of the running match. */
  const tapGoal = (page: FakeDocument) =>
    page
      .slot("matches")
      .querySelectorAll("button")
      .find((b) => b.text() === "+1")
      ?.fire("click");

  const paths = [
    {
      name: "the socket closes for good",
      learn: async (_page: FakeDocument) => live.onStatus("linkRevoked"),
      fetchAnswer: answer(500, "serverError"),
      queueStays: true,
    },
    {
      name: "polling answers 404",
      learn: async (_page: FakeDocument) => live.onStatus(live.goneState as string),
      fetchAnswer: answer(500, "serverError"),
      queueStays: true,
    },
    {
      name: "a send is answered 403 linkRevoked",
      learn: async (page: FakeDocument) => {
        await tapGoal(page);
      },
      fetchAnswer: answer(403, "linkRevoked"),
      queueStays: false,
    },
    {
      name: "a send is answered 404 linkInvalid",
      learn: async (page: FakeDocument) => {
        await tapGoal(page);
      },
      fetchAnswer: answer(404, "linkInvalid"),
      queueStays: false,
    },
  ];

  afterEach(() => vi.useRealTimers());

  it.each(paths)("locks the page and sends nothing more when $name", async (path) => {
    vi.useFakeTimers();
    const fetchMock = path.fetchAnswer;
    vi.stubGlobal("fetch", fetchMock);
    // The stuck entry waits. Where the queue stays, a second entry is on its way to the room:
    // the room answers with a server error, so the entry waits for its next try.
    const queued = path.queueStays ? [goal("c2")] : [];
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1", { tries: 8, stuck: true }, "m2"), ...queued]),
    });
    await vi.advanceTimersByTimeAsync(0);
    const before = fetchMock.mock.calls.length;
    await path.learn(page);
    await vi.advanceTimersByTimeAsync(0);
    const afterLock = fetchMock.mock.calls.length;
    expect(afterLock - before).toBe(path.queueStays ? 0 : 1);
    const buttons = allButtons(page);
    expect(buttons.map((b) => b.text())).toContain("+1");
    if (path.queueStays) {
      // The stuck entry stays in its list with its buttons, now off.
      expect(buttons.map((b) => b.text())).toEqual(
        expect.arrayContaining(["Erneut senden", "Verwerfen"]),
      );
    } else {
      // The answer ended the queue: the notice names the entry that was stuck and the new one.
      expect(page.slot("notice").text()).toContain("2 Eingaben wurden nicht gesendet");
    }
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(page.slot("connection").dataset.state).toBe("linkRevoked");
    expect(page.slot("notice").hidden).toBe(false);
    expect(page.slot("notice").text()).toContain("Dieser Helferlink ist beendet.");
    expect(page.slot("notice").text()).toContain("Frag die Turnierleitung nach dem neuen QR-Code.");

    // Nothing leaves any more: not on "online", not after the retry wait, not after a redraw.
    windowEvents.online?.();
    live.onSnapshot({ ...SNAPSHOT, version: 4 });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock.mock.calls.length).toBe(afterLock);
    expect(allButtons(page).every((b) => b.disabled)).toBe(true);
    expect(page.slot("notice").text()).toContain("Frag die Turnierleitung nach dem neuen QR-Code.");
  });

  it("shows the entries of the queue as not sent after the socket closed for good", async () => {
    vi.stubGlobal("fetch", answer(500, "serverError"));
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2")]),
      [NOT_SENT_KEY]: "[]",
    });
    live.onStatus("linkRevoked");
    expect(page.slot("stuck").hidden).toBe(false);
    expect(page.slot("stuck").text()).toContain("nicht gesendet");
    expect(page.slot("queue").hidden).toBe(true);
  });

  it("keeps the notice when a send that was on its way is answered after the lock", async () => {
    vi.useFakeTimers();
    let answerSend: () => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            answerSend = () =>
              resolve({ status: 200, json: async () => ({ ok: true, version: 4 }) });
          }),
      ),
    );
    const page = await openHelperPage();
    await tapGoal(page);
    live.onStatus("linkRevoked");
    expect(page.slot("notice").text()).toBe(ENDED);
    answerSend();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.slot("notice").hidden).toBe(false);
    expect(page.slot("notice").text()).toBe(ENDED);
    expect(allButtons(page).every((b) => b.disabled)).toBe(true);
  });

  it("keeps its one notice when the queue is empty", async () => {
    vi.stubGlobal("fetch", answer(500, "serverError"));
    const page = await openHelperPage();
    live.onStatus("linkRevoked");
    expect(page.slot("notice").text()).toBe(ENDED);
    live.onSnapshot({ ...SNAPSHOT, version: 4 });
    windowEvents.online?.();
    expect(page.slot("notice").text()).toBe(ENDED);
  });
});

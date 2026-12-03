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
    slotChildren: {
      "field-filter": [Object.assign(new FakeNode("option"), { value: "" })],
    },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", {
    pathname: "/h/AAAAAAAAAAAAAAAAAAAAAA",
    search: "",
  });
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
    live.onSnapshot({
      ...SNAPSHOT,
      version: 4,
      matches: [match(1, "final"), match(2, "live")],
    });
    expect(buttons(page).every((b) => b.disabled)).toBe(true);
  });
});

describe("open helper page that learns the link is gone", () => {
  /** The slots with buttons that send something; the "not sent" list only closes itself. */
  const SLOTS = ["matches", "stuck"];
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
              resolve({
                status: 200,
                json: async () => ({ ok: true, version: 4 }),
              });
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

describe("open helper page after the link ended", () => {
  const QUEUE_KEY = "turnierwand-queue-AAAAAAAA";
  const NOT_SENT_KEY = "turnierwand-not-sent-AAAAAAAA";
  const goal = (clientId: string, matchId = "m1") => ({
    clientId,
    command: { type: "goal", matchId, side: "home", delta: 1 },
    after: [],
  });
  const answer = (status: number, code: string) =>
    vi.fn(async () => ({ status, json: async () => ({ ok: false, code }) }));
  const everything = (page: FakeDocument) =>
    ["notice", "stuck", "not-sent"].map((name) => page.slot(name).text()).join(" ");
  const named = (page: FakeDocument) =>
    everything(page).match(/Spiel 1: Tor Heim \+1/g)?.length ?? 0;
  const noticeItems = (page: FakeDocument) =>
    page
      .slot("notice")
      .querySelectorAll("li")
      .map((li) => li.text());
  const BOTH_DROPPED = ["Spiel 1: Tor Heim +1", "Spiel 2: Tor Heim +1"];

  afterEach(() => vi.useRealTimers());

  // The link ends through two signals, in either order. One is a send answered 403 or 404, which
  // drops the whole queue into the notice. The other is the socket closing for good or the poll
  // answering 404, which drops nothing by itself. Whatever order they come in, the notice names
  // every dropped entry once, one line each, and the head counts them.
  const sendAnswers = {
    "send 403": () => answer(403, "linkRevoked"),
    "send 404": () => answer(404, "linkInvalid"),
  };
  const lateSignals = {
    "socket 4403": () => live.onStatus("linkRevoked"),
    "poll 404": () => live.onStatus(live.goneState as string),
    "online event": () => windowEvents.online?.(),
  };
  const expectNoticeNamesBoth = (page: FakeDocument) => {
    expect(page.slot("notice").text()).toContain("2 Eingaben wurden nicht gesendet");
    expect(noticeItems(page)).toEqual(BOTH_DROPPED);
  };
  const queueTwo = {
    [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2", "m2")]),
  };

  describe.each(Object.keys(sendAnswers) as (keyof typeof sendAnswers)[])(
    "the first send answer is %s",
    (sendAnswer) => {
      it.each(Object.keys(lateSignals) as (keyof typeof lateSignals)[])(
        "keeps both entries in the notice after %s",
        async (signal) => {
          vi.useFakeTimers();
          vi.stubGlobal("fetch", sendAnswers[sendAnswer]());
          const page = await openHelperPage(queueTwo);
          await vi.advanceTimersByTimeAsync(0);
          expectNoticeNamesBoth(page);
          lateSignals[signal]();
          await vi.advanceTimersByTimeAsync(0);
          expectNoticeNamesBoth(page);
          live.onStatus("linkRevoked");
          live.onStatus(live.goneState as string);
          live.onSnapshot({ ...SNAPSHOT, version: 9 });
          expectNoticeNamesBoth(page);
        },
      );
    },
  );

  describe.each(Object.keys(sendAnswers) as (keyof typeof sendAnswers)[])(
    "a send on its way is answered %s",
    (sendAnswer) => {
      it.each(["socket 4403", "poll 404"] as const)(
        "names both entries once the answer arrives after %s",
        async (signal) => {
          vi.useFakeTimers();
          const { status, body } =
            sendAnswer === "send 403"
              ? { status: 403, body: { ok: false, code: "linkRevoked" } }
              : { status: 404, body: { ok: false, code: "linkInvalid" } };
          let reply: () => void = () => {};
          vi.stubGlobal(
            "fetch",
            vi.fn(
              () =>
                new Promise((resolve) => {
                  reply = () => resolve({ status, json: async () => body });
                }),
            ),
          );
          const page = await openHelperPage(queueTwo);
          await vi.advanceTimersByTimeAsync(0);
          lateSignals[signal]();
          expect(page.slot("notice").text()).toBe(ENDED);
          expect(noticeItems(page)).toEqual([]);
          reply();
          await vi.advanceTimersByTimeAsync(0);
          expectNoticeNamesBoth(page);
          expect(named(page)).toBe(1);
        },
      );
    },
  );

  it("names the entries a send dropped after the poll learned the end", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", answer(403, "linkRevoked"));
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(page.slot("notice").text()).toContain("2 Eingaben wurden nicht gesendet");
    live.onStatus("linkRevoked");
    expect(page.slot("notice").text()).toContain("2 Eingaben wurden nicht gesendet");
    expect(page.slot("notice").text()).toContain("Frag die Turnierleitung nach dem neuen QR-Code.");
  });

  it("keeps the dropped entries in the stored not-sent list, so a reload names them", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", answer(403, "linkRevoked"));
    await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(localStorage.getItem(NOT_SENT_KEY) ?? "[]")).toHaveLength(2);
    const stored = localStorage.getItem(NOT_SENT_KEY) as string;
    vi.stubGlobal("fetch", answer(404, "linkInvalid"));
    const reopened = await openHelperPage({ [NOT_SENT_KEY]: stored });
    expect(reopened.slot("not-sent").text()).toContain("Spiel 1: Tor Heim +1: nicht gesendet");
    expect(reopened.slot("not-sent").text()).toContain(
      "Nicht gesendet: Diese Eingaben sind nicht im Turnier angekommen.",
    );
    expect(reopened.slot("not-sent").text()).not.toContain("Rückgängig");
    expect(named(reopened)).toBe(2);
  });

  it.each(["de", "en"] as const)(
    "words the stored not-sent hint for any entry type in %s",
    (locale) => {
      const hint: string = JSON.parse(uiCatalogJson(locale)).helper.notSentListHint;
      expect(hint).not.toMatch(/undo|rückgängig/i);
    },
  );

  it("names an entry that is refused for good after the lock", async () => {
    vi.useFakeTimers();
    let answerSend: () => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            answerSend = () =>
              resolve({
                status: 422,
                json: async () => ({ ok: false, code: "matchFinal" }),
              });
          }),
      ),
    );
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    live.onStatus("linkRevoked");
    expect(named(page)).toBe(2);
    answerSend();
    await vi.advanceTimersByTimeAsync(0);
    expect(named(page)).toBe(2);
    expect(page.slot("notice").text()).toContain("Frag die Turnierleitung nach dem neuen QR-Code.");
  });

  it("sends no second entry when the lock arrives while the first is in flight", async () => {
    vi.useFakeTimers();
    let sent = 0;
    const fetchMock = vi.fn(async () => {
      sent += 1;
      if (sent === 1) live.onStatus("linkRevoked");
      return {
        status: 200,
        json: async () => ({ ok: true, version: 3 + sent }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1"), goal("c2"), goal("c3")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock.mock.calls.length).toBe(1);
  });

  it("schedules no send when a retry answer arrives after the lock", async () => {
    vi.useFakeTimers();
    let answerSend: () => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          answerSend = () =>
            resolve({
              status: 503,
              json: async () => ({ ok: false, code: "internal" }),
            });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await openHelperPage({ [QUEUE_KEY]: JSON.stringify([goal("c1")]) });
    await vi.advanceTimersByTimeAsync(0);
    live.onStatus("linkRevoked");
    answerSend();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(fetchMock.mock.calls.length).toBe(1);
  });

  it("points the card note to the notice that names the dropped entries", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", answer(403, "linkRevoked"));
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    const [note] = page.slot("matches").find((n) => n.classes().includes("not-sent-tag"));
    expect(note?.attrs.href).toBe("#notice");
  });

  it("keeps the button that closes the not-sent list usable", async () => {
    vi.stubGlobal("fetch", answer(500, "internal"));
    const entries = [{ clientId: "n1", command: goal("n1").command }];
    const page = await openHelperPage({
      [NOT_SENT_KEY]: JSON.stringify(entries),
    });
    live.onStatus("linkRevoked");
    const close = page.slot("not-sent").querySelectorAll("button");
    expect(close.map((b) => b.text())).toEqual(["Schließen"]);
    expect(close[0]?.disabled).toBe(false);
    await close[0]?.fire("click");
    expect(page.slot("not-sent").hidden).toBe(true);
  });

  it("shows no goal toast and no undo link on a locked page", async () => {
    vi.useFakeTimers();
    // The send never answers: the goal stays queued, so its undo link shows.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const page = await openHelperPage();
    const toastOnScreen = () => page.body.find((n) => n.classList.contains("toast")).length;
    const goalButton = () =>
      page
        .slot("matches")
        .querySelectorAll("button")
        .find((b) => b.text() === "+1");
    await goalButton()?.fire("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(toastOnScreen()).toBe(1);
    expect(page.slot("matches").querySelector(".undo-last")).not.toBeNull();
    live.onStatus("linkRevoked");
    expect(toastOnScreen()).toBe(0);
    expect(page.slot("matches").querySelector(".undo-last")).toBeNull();
    // A tap that was already on its way when the page locked adds neither.
    await goalButton()?.fire("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(toastOnScreen()).toBe(0);
    expect(page.slot("matches").querySelector(".undo-last")).toBeNull();
  });

  it("hides the tap hint once the link ended", async () => {
    vi.stubGlobal("fetch", answer(500, "internal"));
    const page = await openHelperPage();
    expect(page.slot("intro").hidden).toBe(false);
    live.onStatus("linkRevoked");
    expect(page.slot("intro").hidden).toBe(true);
  });

  it("tells a volunteer what to tap for entries that did not arrive, without the word server", async () => {
    vi.stubGlobal("fetch", answer(500, "internal"));
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([{ ...goal("c1"), tries: 8, stuck: true }]),
    });
    const text = page.slot("stuck").text();
    expect(text).toContain("Diese Eingaben sind nicht angekommen, auch nach mehreren Versuchen.");
    expect(text).toContain("Tippe auf „Erneut senden“ oder „Verwerfen“.");
    expect(text).not.toContain("Server");
  });

  it("tells a volunteer that a failing send needs nothing from them", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", answer(500, "internal"));
    const page = await openHelperPage({
      [QUEUE_KEY]: JSON.stringify([goal("c1")]),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(page.slot("notice").text()).toBe(
      "Wird gleich noch einmal gesendet. Du musst nichts tun.",
    );
  });
});

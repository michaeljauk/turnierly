import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
import { adminState, helperCommand, levelKnockout, playGroups } from "./helpers/cup";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The helper page and the helper links of the organiser page run as modules against a small fake
 * page and the real Worker. The live socket is in the test's hands: no live update arrives
 * unless a test sends one. Each test opens one page: the module registry is reset before the
 * test talks to the Worker, since a reset during the test would reload the Worker's rooms.
 */

const live = vi.hoisted(() => ({
  onSnapshot: (_snapshot: unknown): void => {
    throw new Error("the page did not connect");
  },
}));

vi.mock("../public/js/live.js", () => ({
  connectLive: (options: { onSnapshot: (snapshot: unknown) => void }) => {
    live.onSnapshot = options.onSnapshot;
    return { close: () => {}, connected: true };
  },
}));

type Fetch = (path: string, init?: { method?: string; body?: string }) => Promise<unknown>;

/** Requests of the page go through the whole Worker, with the organiser's cookie if given. */
const worker =
  (cookie?: string): Fetch =>
  (path, init = {}) =>
    call(path, {
      ...(init.method ? { method: init.method } : {}),
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(cookie ? { cookie } : {}),
    });

interface Snapshot {
  version: number;
  matches: {
    id: string;
    field: number;
    status: string;
    groupId: string | null;
    score: { home: number; away: number } | null;
  }[];
}

const windowEvents: Record<string, () => void> = {};
const QUEUE_KEY = (token: string) => `turnierwand-queue-${token.slice(0, 8)}`;

async function helperState(token: string): Promise<Snapshot> {
  return json<Snapshot>(await call(`/api/v1/helper/${token}/state`));
}

/** Opens `/h/<token><search>` with the link's current snapshot. */
async function openHelperPage(
  token: string,
  {
    search = "",
    fetch = worker(),
    onLine = true,
    storage: stored = {},
  }: { search?: string; fetch?: Fetch; onLine?: boolean; storage?: Record<string, string> } = {},
) {
  const snapshot = await helperState(token);
  const storage = new Map(Object.entries(stored));
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: { "turnierwand-snapshot": snapshot },
    slotChildren: { "field-filter": [Object.assign(new FakeNode("option"), { value: "" })] },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", { pathname: `/h/${token}`, search });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: () => void) => void (windowEvents[type] = listener),
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { onLine });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", fetch);
  await import("../public/js/helper.js");
  const matches = page.slot("matches");
  /** The card of a match, or undefined when the page shows none. */
  const card = (matchId: string) => matches.querySelector(`[data-match="${matchId}"]`) ?? undefined;
  const buttonIn = (node: FakeNode | undefined, text: string) =>
    node?.find((n) => n.tag === "button" && n.text() === text)[0];
  return {
    page,
    snapshot,
    storage,
    card,
    shownIds: () =>
      matches.find((n) => "data-match" in n.attrs).map((n) => n.attrs["data-match"] as string),
    score: (matchId: string) => card(matchId)?.querySelector(".big-score strong")?.text(),
    tap: (matchId: string, text: string, label?: string) => {
      const button = card(matchId)?.find(
        (n) =>
          n.tag === "button" &&
          n.text() === text &&
          (label === undefined || n.attrs["aria-label"] === label),
      )[0];
      if (!button) throw new Error(`no button ${label ?? text} on ${matchId}`);
      return button.fire("click");
    },
    buttonIn,
    toast: () => page.body.find((n) => n.classList.contains("toast"))[0],
  };
}

beforeEach(() => vi.resetModules());

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let tournaments = 0;
const address = (name: string) => `helper-page-${name}-${++tournaments}`;

/** A cup with the first group match of each field running. */
async function cupWithLiveFields(name: string) {
  const { cookie } = await signInAs();
  const slug = address(name);
  const { token } = await setUpCup(cookie, slug);
  const { matches } = await helperState(token);
  const firstOn = (field: number) => matches.find((m) => m.field === field && m.groupId !== null);
  const running = [firstOn(1), firstOn(2)].map((m) => {
    if (!m) throw new Error("the cup has a group match on both fields");
    return m;
  });
  for (const m of running) await helperCommand(token, { type: "startMatch", matchId: m.id });
  return { cookie, slug, token, running };
}

describe("a helper link for one field", () => {
  it("shows the cards of its field only and offers no choice of another field", async () => {
    const { token } = await cupWithLiveFields("field");
    const one = await openHelperPage(token, { search: "?field=1" });
    const fieldOf = new Map(one.snapshot.matches.map((m) => [m.id, m.field]));
    expect(one.shownIds().length).toBeGreaterThan(0);
    expect(one.shownIds().map((id) => fieldOf.get(id))).toEqual(one.shownIds().map(() => 1));
    expect(one.page.slot("field-choice").hidden).toBe(true);
  });

  it("arrives with the field choice hidden, so that it never flashes", async () => {
    const { token } = await cupWithLiveFields("field-markup");
    const choice = (html: string) =>
      /<label[^>]*data-slot="field-choice"[^>]*>/.exec(html)?.[0] ?? "";
    const oneField = await (await call(`/h/${token}?field=1`)).text();
    const allFields = await (await call(`/h/${token}`)).text();
    expect(choice(oneField)).toMatch(/\shidden/);
    expect(choice(allFields)).not.toBe("");
    expect(choice(allFields)).not.toMatch(/\shidden/);
  });

  it("control: without a field the page shows both fields and the choice", async () => {
    const { token } = await cupWithLiveFields("all-fields");
    const all = await openHelperPage(token);
    const fieldOf = new Map(all.snapshot.matches.map((m) => [m.id, m.field]));
    expect(new Set(all.shownIds().map((id) => fieldOf.get(id)))).toEqual(new Set([1, 2]));
    expect(all.page.slot("field-choice").hidden).toBe(false);
  });
});

describe("the view of every field", () => {
  it("offers no Anpfiff on a field with a live match, and one on a free field", async () => {
    const { token, running } = await cupWithLiveFields("anpfiff");
    await helperCommand(token, { type: "finishMatch", matchId: running[1]?.id });
    const all = await openHelperPage(token);
    const fieldOf = new Map(all.snapshot.matches.map((m) => [m.id, m.field]));
    const startFields = all
      .shownIds()
      .filter((id) => all.buttonIn(all.card(id), "Anpfiff"))
      .map((id) => fieldOf.get(id));
    expect(startFields).not.toContain(1);
    expect(startFields).toContain(2);
  });
});

describe("a goal on the helper page", () => {
  it("shows a toast with Rückgängig, and Rückgängig takes the goal back", async () => {
    const { token, running } = await cupWithLiveFields("toast");
    const id = running[0]?.id as string;
    const helper = await openHelperPage(token, { search: "?field=1" });
    await helper.tap(id, "+1", "Tor Heim +1");
    expect(helper.score(id)).toBe("1:0");
    const toast = helper.toast();
    expect(toast?.text()).toContain("eingetragen");
    const undo = helper.buttonIn(toast, "Rückgängig");
    if (!undo) throw new Error("no Rückgängig in the toast");
    await undo.fire("click");
    expect(helper.score(id)).toBe("0:0");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    const room = await helperState(token);
    expect(room.matches.find((m) => m.id === id)).toMatchObject({ status: "live" });
    expect(helper.score(id)).toBe("0:0");
  });

  it("names the stored goal in the link under the score", async () => {
    const { token, running } = await cupWithLiveFields("link");
    const id = running[0]?.id as string;
    const helper = await openHelperPage(token, { search: "?field=1" });
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    const link = helper.card(id)?.querySelector(".undo-last");
    expect(link?.text()).toMatch(/^Letzten Eintrag zurücknehmen: Tor für /);
    await link?.fire("click");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    const room = await helperState(token);
    expect(room.version).toBeGreaterThan(helper.snapshot.version + 1);
    expect(helper.score(id)).toBe("0:0");
  });
});

describe("the link under the score while an Abpfiff is in flight", () => {
  it("says why the greyed link of the earlier entry waits", async () => {
    const { token, running } = await cupWithLiveFields("link-waits");
    const id = running[0]?.id as string;
    const send = worker();
    const fetch = vi.fn<Fetch>((path, init) =>
      init?.body?.includes("finishMatch")
        ? Promise.reject(new TypeError("no network"))
        : send(path, init),
    );
    const helper = await openHelperPage(token, { search: "?field=1", fetch });
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await helper.tap(id, "Abpfiff");
    await vi.advanceTimersByTimeAsync(0);
    const hint = () => helper.card(id)?.querySelector(".undo-wait");
    expect(hint()).toBeFalsy();
    // The Abpfiff was sent once and stays queued: taking it back queues an undo behind it.
    await helper.card(id)?.querySelector(".undo-last")?.fire("click");
    await vi.advanceTimersByTimeAsync(0);
    const link = helper.card(id)?.querySelector(".undo-last");
    expect(link?.text()).toMatch(/^Letzten Eintrag zurücknehmen: Tor für /);
    expect(link?.disabled).toBe(true);
    expect(hint()?.text()).toBe("Erst wenn der Abpfiff gespeichert ist.");
  });
});

describe("an own goal the room stored while its answer is outstanding", () => {
  it("counts once", async () => {
    const { token, running } = await cupWithLiveFields("stored-once");
    const id = running[0]?.id as string;
    const goal = { type: "goal", matchId: id, side: "home", delta: 1 };
    const clientId = "stored-goal-0001";
    expect((await helperCommand(token, { ...goal, clientId })).status).toBe(200);
    // The answer never arrives: the queue still holds the goal it sent.
    const queue = [{ clientId, command: goal, after: [], attempted: true }];
    const helper = await openHelperPage(token, {
      search: "?field=1",
      fetch: () => new Promise(() => {}),
      storage: { [QUEUE_KEY(token)]: JSON.stringify(queue) },
    });
    expect(helper.score(id)).toBe("1:0");
  });
});

describe("a field link for a field that the plan does not have", () => {
  it("shows every field and the choice, like a link without a field", async () => {
    const { token } = await cupWithLiveFields("no-such-field");
    const helper = await openHelperPage(token, { search: "?field=7" });
    const fieldOf = new Map(helper.snapshot.matches.map((m) => [m.id, m.field]));
    expect(new Set(helper.shownIds().map((id) => fieldOf.get(id)))).toEqual(new Set([1, 2]));
    expect(helper.page.slot("field-choice").hidden).toBe(false);
    expect(helper.page.slot("field-filter").value).toBe("");
  });
});

describe("a live update or poll that is older than the page", () => {
  /** The room holds 1:1; the page took it from the answer to its own goal. */
  async function pageAfterOwnGoal(name: string) {
    const { token, running } = await cupWithLiveFields(name);
    const id = running[0]?.id as string;
    const helper = await openHelperPage(token, { search: "?field=1" });
    // Another phone's goal; its live update is still on its way.
    expect(
      (await helperCommand(token, { type: "goal", matchId: id, side: "away", delta: 1 })).status,
    ).toBe(200);
    const late = await helperState(token);
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    expect(helper.score(id)).toBe("1:1");
    return { helper, id, late, token };
  }

  it("does not take the score of a late live update back from the page", async () => {
    const { helper, id, late, token } = await pageAfterOwnGoal("late-frame");
    expect(late.version).toBeLessThan((await helperState(token)).version);
    live.onSnapshot(late);
    expect(helper.score(id)).toBe("1:1");
  });

  it("does not take the score of a late poll back from the page", async () => {
    const { helper, id, late } = await pageAfterOwnGoal("late-poll");
    // A poll answer reaches the page the same way as a frame: through `onSnapshot`.
    live.onSnapshot(late);
    expect(helper.score(id)).toBe("1:1");
  });

  it("takes a newer update", async () => {
    const { helper, id, token } = await pageAfterOwnGoal("newer-frame");
    await helperCommand(token, { type: "goal", matchId: id, side: "away", delta: 1 });
    live.onSnapshot(await helperState(token));
    expect(helper.score(id)).toBe("1:2");
  });
});

describe("an own goal that the room stored", () => {
  it("is not among the entries that wait, while its answer is outstanding", async () => {
    const { token, running } = await cupWithLiveFields("stored-not-waiting");
    const id = running[0]?.id as string;
    const goal = { type: "goal", matchId: id, side: "home", delta: 1 };
    const clientId = "stored-goal-0002";
    expect((await helperCommand(token, { ...goal, clientId })).status).toBe(200);
    const queue = [{ clientId, command: goal, after: [], attempted: true }];
    const helper = await openHelperPage(token, {
      search: "?field=1",
      fetch: () => new Promise(() => {}),
      storage: { [QUEUE_KEY(token)]: JSON.stringify(queue) },
    });
    expect(helper.page.slot("queue").hidden).toBe(true);
    expect(helper.card(id)?.querySelector(".tag")?.text() ?? "").not.toContain("warten");
  });

  it("control: an entry the room does not hold waits", async () => {
    const { token, running } = await cupWithLiveFields("unstored-waiting");
    const id = running[0]?.id as string;
    const goal = { type: "goal", matchId: id, side: "home", delta: 1 };
    const queue = [{ clientId: "unstored-0001", command: goal, after: [], attempted: true }];
    const helper = await openHelperPage(token, {
      search: "?field=1",
      fetch: () => new Promise(() => {}),
      storage: { [QUEUE_KEY(token)]: JSON.stringify(queue) },
    });
    expect(helper.page.slot("queue").hidden).toBe(false);
  });
});

describe("sending while the browser says it is offline", () => {
  it("sends the goal when the network works", async () => {
    const { token, running } = await cupWithLiveFields("online-wrong");
    const id = running[0]?.id as string;
    const fetch = vi.fn(worker());
    const helper = await openHelperPage(token, { search: "?field=1", fetch, onLine: false });
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    expect(fetch).toHaveBeenCalled();
    expect(helper.page.slot("offline").hidden).toBe(true);
    const room = await helperState(token);
    expect(room.matches.find((m) => m.id === id)).toMatchObject({ status: "live" });
  });

  it("keeps the goal after a failed try, shows the banner and tries again", async () => {
    const { token, running } = await cupWithLiveFields("retry");
    const id = running[0]?.id as string;
    let down = true;
    const send = worker();
    const fetch = vi.fn<Fetch>((path, init) =>
      down ? Promise.reject(new TypeError("no network")) : send(path, init),
    );
    const helper = await openHelperPage(token, { search: "?field=1", fetch });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(helper.storage.get(QUEUE_KEY(token)) ?? "[]")).toHaveLength(1);
    expect(helper.page.slot("offline").hidden).toBe(false);
    down = false;
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    expect(fetch.mock.calls.length).toBeGreaterThan(1);
    expect(helper.page.slot("offline").hidden).toBe(true);
    expect(helper.score(id)).toBe("1:0");
  });
});

describe("Abpfiff of a level knockout match", () => {
  async function levelSemifinal(name: string) {
    const { cookie } = await signInAs();
    const slug = address(name);
    const { token } = await setUpCup(cookie, slug);
    await playGroups(cookie, slug, token);
    await levelKnockout(token, "finals-sf1");
    return { cookie, slug, token, id: "finals-sf1" };
  }

  /** Abpfiff, then +1 for home in the shoot-out. */
  async function countOne(helper: Awaited<ReturnType<typeof openHelperPage>>, id: string) {
    await helper.tap(id, "Abpfiff");
    expect(helper.card(id)?.querySelector(".penalty-entry")).not.toBeNull();
    await helper.tap(id, "+1", "Neunmeter Heim +1");
    expect(helper.card(id)?.querySelector(".penalty-count")?.text()).toBe("1:0");
  }

  it("opens the counters, and after the confirmed Abpfiff shows neither them nor Abpfiff", async () => {
    const { token, id } = await levelSemifinal("pens");
    const fetch = vi.fn<Fetch>(() => Promise.reject(new TypeError("no network")));
    // The queue keeps trying; its next try waits on a timer that this test never runs.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const helper = await openHelperPage(token, { fetch });
    await countOne(helper, id);
    await helper.tap(id, "Abpfiff");
    expect(helper.card(id)?.querySelector(".penalty-entry")).toBeNull();
    expect(helper.buttonIn(helper.card(id), "Abpfiff")).toBeUndefined();
    expect(helper.card(id)?.text()).toContain("Abpfiff ist eingetragen und wird gesendet.");
    expect(helper.card(id)?.text()).toContain("1:0 n. N.");
  });

  it("shows the shoot-out on the card of the finished match", async () => {
    const { token, id } = await levelSemifinal("pens-done");
    const helper = await openHelperPage(token);
    await countOne(helper, id);
    await helper.tap(id, "Abpfiff");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    const card = helper.card(id);
    expect(card?.classList.contains("done")).toBe(true);
    expect(card?.querySelector(".teams strong")?.text()).toBe("1:1, 1:0 n. N.");
  });

  it("disables +1, -1 and the link of an earlier goal while the Abpfiff waits to be sent", async () => {
    const { token, id } = await levelSemifinal("pens-waiting");
    const fetch = vi.fn<Fetch>(() => Promise.reject(new TypeError("no network")));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const helper = await openHelperPage(token, { fetch });
    await helper.tap(id, "+1", "Tor Heim +1");
    await helper.tap(id, "Abpfiff");
    const buttons = helper.card(id)?.find((n) => n.tag === "button") ?? [];
    const goalButtons = buttons.filter((b) => /^Tor /.test(b.attrs["aria-label"] ?? ""));
    expect(goalButtons).toHaveLength(4);
    expect(goalButtons.map((b) => b.disabled)).toEqual([true, true, true, true]);
    // The Abpfiff itself is the one entry the link still takes back.
    expect(helper.card(id)?.querySelector(".undo-last")?.disabled).toBe(false);
  });

  it("ends nothing when the room refuses the shoot-out, and says so near the thumb", async () => {
    const { token, id } = await levelSemifinal("pens-refused");
    const helper = await openHelperPage(token);
    await countOne(helper, id);
    // Another phone's goal reaches the room; this page has no live update of it.
    await helperCommand(token, { type: "goal", matchId: id, side: "away", delta: 1 });
    await helper.tap(id, "Abpfiff");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    expect(helper.toast()?.text()).toMatch(/^Abpfiff nicht gesendet: /);
    const room = await helperState(token);
    expect(room.matches.find((m) => m.id === id)).toMatchObject({ status: "live" });
  });
});

// ---------------------------------------------------------------------------------------------
// The organiser page: helper links and the shoot-out field of a result

class FakeFormData {
  private readonly values = new Map<string, string>();
  constructor(form: FakeNode) {
    for (const node of form.find((n) => n.attrs.name !== undefined)) {
      this.values.set(node.attrs.name as string, node.value);
    }
  }
  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
}

async function openAdmin(cookie: string, slug: string, step: string) {
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: {
      "turnierwand-snapshot": await adminState(cookie, slug),
      "turnierwand-page": { slug, role: "admin" },
    },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("FormData", FakeFormData);
  vi.stubGlobal("location", {
    pathname: `/admin/t/${slug}`,
    search: `?step=${step}`,
    origin: "https://turnierwand.example",
  });
  vi.stubGlobal("history", { pushState: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", worker(cookie));
  await import("../public/js/admin.js");
  return page.slot("step");
}

describe("the shoot-out field of a result", () => {
  /** Whether the result row of the match offers the shoot-out field and its button. */
  async function offers(cookie: string, slug: string, matchId: string) {
    const number = (await adminState(cookie, slug)).matches.find((m) => m.id === matchId)?.number;
    const step = await openAdmin(cookie, slug, "results");
    const row = step
      .find((n) => n.tag === "tr")
      .find((r) => r.children[0]?.text() === String(number));
    if (!row) throw new Error(`no row for match ${number}`);
    return {
      field: row.querySelector(".pen") !== null,
      button: row.find((n) => n.tag === "button" && n.text() === "Neunmeter speichern").length > 0,
    };
  }

  it("is not offered in a level group match when the tiebreak order has no shoot-out", async () => {
    const { cookie } = await signInAs();
    const slug = address("admin-pens-group");
    const { token } = await setUpCup(cookie, slug);
    const group = (await adminState(cookie, slug)).matches.find((m) => m.groupId !== null);
    if (!group) throw new Error("no group match");
    await helperCommand(token, { type: "startMatch", matchId: group.id });
    expect(await offers(cookie, slug, group.id)).toEqual({ field: false, button: false });
  });

  it("is offered in a level knockout match", async () => {
    const { cookie } = await signInAs();
    const slug = address("admin-pens-knockout");
    const { token } = await setUpCup(cookie, slug);
    await playGroups(cookie, slug, token);
    await levelKnockout(token, "finals-sf1");
    expect(await offers(cookie, slug, "finals-sf1")).toEqual({ field: true, button: true });
  });
});

describe("the share step of the organiser page", () => {
  it("shows the link of a field at an address that opens that field", async () => {
    const { cookie } = await signInAs();
    const slug = address("share-field");
    const { version } = await setUpCup(cookie, slug);
    const made = await command(cookie, slug, {
      type: "rotateHelperLink",
      label: "Feld 2",
      field: 2,
      expectedVersion: version,
    });
    expect(made.status).toBe(200);
    const step = await openAdmin(cookie, slug, "share");
    const fieldTwo = () =>
      step
        .find(
          (n) =>
            n.attrs.class === "share-row" && n.find((c) => c.tag === "h4")[0]?.text() === "Feld 2",
        )
        .flatMap((row) => row.find((n) => n.tag === "input"))
        .map((input) => input.value);
    await vi.waitFor(() => expect(fieldTwo()).toHaveLength(1));
    expect(fieldTwo()[0]).toMatch(/^https:\/\/turnierwand\.example\/h\/[^/?]+\?field=2$/);
  });
});

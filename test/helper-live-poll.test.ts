import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { adminState, helperCommand, levelKnockout, playGroups } from "./helpers/cup";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The helper page and the helper links of the organiser page run as modules against a small fake
 * page and the real Worker. The live socket is in the test's hands: no live update arrives
 * unless a test sends one. Each test opens one page: the module registry is reset before the
 * test talks to the Worker, since a reset during the test would reload the Worker's rooms.
 */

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
  vi.stubGlobal("location", {
    pathname: `/h/${token}`,
    search,
    href: `https://turnierwand.example/h/${token}`,
    protocol: "https:",
  });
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

describe("the real poll of live.js", () => {
  it("does not take the score of a late poll answer back from the page", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.stubGlobal(
      "WebSocket",
      Object.assign(
        function () {
          throw new Error("blocked");
        },
        { OPEN: 1, CONNECTING: 0 },
      ),
    );
    const { token, running } = await cupWithLiveFields("real-poll");
    const id = running[0]?.id as string;
    let release: (res: unknown) => void = () => {};
    const slowPoll = new Promise((resolve) => (release = resolve));
    const viaWorker = worker();
    const routed: Fetch = (path, init) =>
      path.endsWith("/state") ? slowPoll : viaWorker(path, init);
    const helper = await openHelperPage(token, { search: "?field=1", fetch: routed });
    // Another phone stores an away goal (version n+1).
    expect(
      (await helperCommand(token, { type: "goal", matchId: id, side: "away", delta: 1 })).status,
    ).toBe(200);
    const older = await call(`/api/v1/helper/${token}/state`);
    // The poll timer fires; its answer (version n+1) is on its way.
    await vi.advanceTimersByTimeAsync(60_000);
    // Own goal: the answer (version n+2) shows 1:1.
    await helper.tap(id, "+1", "Tor Heim +1");
    await vi.waitFor(() => expect(helper.storage.get(QUEUE_KEY(token))).toBeUndefined());
    expect(helper.score(id)).toBe("1:1");
    // The old poll answer arrives now.
    release(older);
    await vi.advanceTimersByTimeAsync(10);
    expect(helper.score(id)).toBe("1:1");
  });
});

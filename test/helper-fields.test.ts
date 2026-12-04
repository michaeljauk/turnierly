import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { call, command, createTournament, json, signInAs } from "./helpers/api";
import { adminState, helperCommand } from "./helpers/cup";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The helper page and the helper links step for a tournament with one field and with four
 * fields. A tournament with one field reads as one queue: the current match, "Danach", the
 * rest. Nothing names a field and nothing offers a choice of one.
 */

vi.mock("../public/js/live.js", () => ({
  connectLive: () => ({ close: () => {}, connected: true }),
}));

type Fetch = (path: string, init?: { method?: string; body?: string }) => Promise<unknown>;

const worker: Fetch = (path, init = {}) =>
  call(path, {
    ...(init.method ? { method: init.method } : {}),
    ...(init.body === undefined ? {} : { body: init.body }),
  });

interface Snapshot {
  matches: { id: string; field: number; status: string }[];
}

let tournaments = 0;

/**
 * Two groups of four teams: with four fields the first round plays on every field. Answers the
 * helper token and the organiser's cookie.
 */
async function cupOn(fields: number, fieldNoun?: string) {
  const { cookie } = await signInAs();
  const slug = `helper-fields-${fields}-${++tournaments}`;
  let version = await createTournament(cookie, slug);
  const send = async (cmd: Record<string, unknown>) => {
    const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
    const body = await json<{ version: number; data?: Record<string, unknown> }>(res);
    if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
    version = body.version;
    return body.data ?? {};
  };
  const teams = Array.from({ length: 8 }, (_, i) => ({ id: `t${i + 1}`, name: `FC T${i + 1}` }));
  await send({ type: "setTeams", teams });
  await send({
    type: "setStages",
    stages: [{ id: "groups", kind: "group", order: 1, matchMinutes: 12, pauseMinutes: 2, fields }],
  });
  const group = (id: string, members: typeof teams) => ({
    id,
    stageId: "groups",
    name: `Gruppe ${id}`,
    entrants: members.map((t) => ({ kind: "team", teamId: t.id })),
  });
  await send({
    type: "setGroups",
    stageId: "groups",
    groups: [group("A", teams.slice(0, 4)), group("B", teams.slice(4))],
  });
  await send({ type: "generateGroupSchedule", stageId: "groups" });
  if (fieldNoun) {
    await send({
      type: "updateDetails",
      name: "Example Cup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: false,
      fieldNoun,
    });
  }
  const link = await send({ type: "rotateHelperLink", label: "Helfer" });
  return { cookie, slug, token: String(link.token), version };
}

async function helperState(token: string): Promise<Snapshot> {
  return json<Snapshot>(await call(`/api/v1/helper/${token}/state`));
}

/** Starts the first match of every field that has one. */
async function startFirstMatches(token: string) {
  const { matches } = await helperState(token);
  const firstOnField = new Map<number, string>();
  for (const m of matches) if (!firstOnField.has(m.field)) firstOnField.set(m.field, m.id);
  for (const id of firstOnField.values()) {
    expect((await helperCommand(token, { type: "startMatch", matchId: id })).status).toBe(200);
  }
}

async function openHelperPage(token: string, search = "") {
  const snapshot = await helperState(token);
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: { "turnierwand-snapshot": snapshot },
    slotChildren: { "field-filter": [Object.assign(new FakeNode("option"), { value: "" })] },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", { pathname: `/h/${token}`, search });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", worker);
  await import("../public/js/helper.js");
  const matches = page.slot("matches");
  return {
    page,
    snapshot,
    headings: () => matches.find((n) => n.tag === "h2").map((n) => n.text()),
    cardHeads: () => matches.find((n) => n.classList.contains("card-head")).map((n) => n.text()),
    cards: () => matches.find((n) => "data-match" in n.attrs),
    choice: () => page.slot("field-choice"),
  };
}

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

/** The helper links step of the organiser page, drawn from the tournament's admin state. */
async function openHelperLinksStep(cookie: string, slug: string) {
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
    search: "?step=helpers",
    origin: "https://turnierwand.example",
  });
  vi.stubGlobal("history", { pushState: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", (path: string, init: { method?: string; body?: string } = {}) =>
    call(path, {
      ...(init.method ? { method: init.method } : {}),
      ...(init.body === undefined ? {} : { body: init.body }),
      cookie,
    }),
  );
  await import("../public/js/admin.js");
  return page.slot("step");
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("the helper page of a tournament with one field", () => {
  it("shows the current match, Danach and the rest, with no field named and no choice of one", async () => {
    const { token } = await cupOn(1);
    await startFirstMatches(token);
    const helper = await openHelperPage(token);
    expect(helper.headings()).toEqual(["Danach"]);
    expect(helper.cardHeads().some((head) => head.includes("Feld"))).toBe(false);
    expect(helper.choice().hidden).toBe(true);
    const cards = helper.cards();
    expect(cards[0]?.classList.contains("live")).toBe(true);
    expect(cards[1]?.classList.contains("live")).toBe(false);
    expect(helper.page.slot("matches").text()).toContain("Weitere Spiele");
  });

  it("reads the same for a link that names the field", async () => {
    const { token } = await cupOn(1);
    await startFirstMatches(token);
    const helper = await openHelperPage(token, "?field=1");
    expect(helper.headings()).toEqual(["Danach"]);
    expect(helper.cardHeads().some((head) => head.includes("Feld"))).toBe(false);
    expect(helper.choice().hidden).toBe(true);
    expect(helper.cards()[0]?.classList.contains("live")).toBe(true);
  });

  it("makes the first match to start the current one when nothing runs", async () => {
    const { token } = await cupOn(1);
    const helper = await openHelperPage(token);
    expect(helper.headings()).toEqual(["Danach"]);
    expect(helper.cards()[0]?.classList.contains("live")).toBe(false);
  });

  it("arrives with the field choice hidden, so that it never flashes", async () => {
    const { token } = await cupOn(1);
    const html = await (await call(`/h/${token}`)).text();
    const choice = /<label[^>]*data-slot="field-choice"[^>]*>/.exec(html)?.[0] ?? "";
    expect(choice).not.toBe("");
    expect(choice).toMatch(/\shidden/);
  });
});

describe("the helper page of a tournament with four fields", () => {
  it("names every field, offers the choice and shows the field in each card", async () => {
    const { token } = await cupOn(4);
    await startFirstMatches(token);
    const helper = await openHelperPage(token);
    expect(helper.headings()).toEqual(["Feld 1", "Feld 2", "Feld 3", "Feld 4"]);
    expect(helper.cardHeads().every((head) => /Feld \d/.test(head))).toBe(true);
    expect(helper.choice().hidden).toBe(false);
    expect(helper.page.slot("field-filter").children.map((o) => o.text())).toEqual([
      "Alle Felder",
      "Feld 1",
      "Feld 2",
      "Feld 3",
      "Feld 4",
    ]);
  });

  it("keeps the field heading for a link of one field, and offers no choice", async () => {
    const { token } = await cupOn(4);
    await startFirstMatches(token);
    const helper = await openHelperPage(token, "?field=2");
    expect(helper.headings()[0]).toBe("Feld 2");
    expect(helper.cardHeads().every((head) => head.includes("Feld 2"))).toBe(true);
    expect(helper.choice().hidden).toBe(true);
  });

  it("arrives with the field choice shown", async () => {
    const { token } = await cupOn(4);
    const html = await (await call(`/h/${token}`)).text();
    const choice = /<label[^>]*data-slot="field-choice"[^>]*>/.exec(html)?.[0] ?? "";
    expect(choice).not.toBe("");
    expect(choice).not.toMatch(/\shidden/);
  });
});

describe("a helper link made for a tournament with one field", () => {
  it("opens the page without a field in the address", async () => {
    const { cookie, slug } = await cupOn(1);
    const step = await openHelperLinksStep(cookie, slug);
    const form = step.querySelector("form");
    const [label] = step.find((n) => n.attrs.name === "label");
    if (!form || !label) throw new Error("no helper link form");
    expect(step.find((n) => n.attrs.name === "field")).toHaveLength(0);
    label.value = "Anna";
    await form.fire("submit");
    await vi.waitFor(() => expect(step.querySelector("input.mono")).not.toBeNull());
    expect(step.querySelector("input.mono")?.value).toMatch(/\/h\/[\w-]{22}$/);
  });
});

describe("the helper page of a tournament with four tables", () => {
  it("names every table in headings, cards and the choice", async () => {
    const { token } = await cupOn(4, "table");
    await startFirstMatches(token);
    const helper = await openHelperPage(token);
    expect(helper.headings()).toEqual(["Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"]);
    expect(helper.cardHeads().every((head) => /Tisch \d/.test(head))).toBe(true);
    expect(helper.cardHeads().some((head) => head.includes("Feld"))).toBe(false);
    expect(helper.page.slot("field-word").text()).toBe("Tisch");
    expect(helper.page.slot("field-filter").children.map((o) => o.text())).toEqual([
      "Alle Tische",
      "Tisch 1",
      "Tisch 2",
      "Tisch 3",
      "Tisch 4",
    ]);
  });

  it("arrives with the word of the tournament in the choice", async () => {
    const { token } = await cupOn(4, "table");
    const html = await (await call(`/h/${token}`)).text();
    expect(html).toContain('<span data-slot="field-word">Tisch</span>');
    expect(html).toContain('<option value="">Alle Tische</option>');
  });

  it("names no table with one table", async () => {
    const { token } = await cupOn(1, "table");
    await startFirstMatches(token);
    const helper = await openHelperPage(token);
    expect(helper.headings()).toEqual(["Danach"]);
    expect(helper.cardHeads().some((head) => head.includes("Tisch"))).toBe(false);
  });

  it("offers a link per table in the helper links step", async () => {
    const { cookie, slug } = await cupOn(4, "table");
    const step = await openHelperLinksStep(cookie, slug);
    const [select] = step.find((n) => n.attrs.name === "field");
    expect(select?.options.map((o) => o.text())).toEqual([
      "Alle Tische",
      "Tisch 1",
      "Tisch 2",
      "Tisch 3",
      "Tisch 4",
    ]);
    expect(step.text()).toContain("Bezeichnung (z. B. Tisch 1)");
    expect(step.text()).toContain("Gilt für");
  });
});

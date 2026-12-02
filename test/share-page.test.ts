import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/**
 * The share step of the organiser page runs as a module against a small fake page. The network is
 * a room that keeps helper links and answers the share addresses like the Worker: absolute URLs,
 * helper URLs only for links that still work.
 */

const live = vi.hoisted(() => ({}));
vi.mock("../public/js/live.js", () => ({ connectLive: () => live }));

const SLUG = "cup";
const ORIGIN = "https://turniere.example.org";
const PLAN = `${ORIGIN}/t/${SLUG}`;

interface Link {
  id: string;
  label: string;
  field?: number;
  createdAt: string;
  revokedAt: string | null;
}

type Sent = Record<string, unknown> & { type: string };

class ShareRoom {
  version = 10;
  links: Link[] = [];
  /** Tokens by link id. A working link without a token is one the room can no longer show. */
  readonly tokens = new Map<string, string>();
  private made = 0;

  constructor(
    readonly fields: number,
    readonly visibility: "draft" | "public",
  ) {}

  addLink(label: string, field?: number, token: string | null = `token-${label}`) {
    const id = `link-${(this.made += 1)}`;
    this.links.push({
      id,
      label,
      ...(field === undefined ? {} : { field }),
      createdAt: "2027-01-09T08:00:00Z",
      revokedAt: null,
    });
    if (token !== null) this.tokens.set(id, token);
    return id;
  }

  snapshot() {
    const stages = [
      {
        id: "groups",
        kind: "group",
        order: 1,
        matchMinutes: 12,
        pauseMinutes: 2,
        fields: this.fields,
      },
    ];
    return {
      version: this.version,
      updatedAt: "2027-01-09T09:00:00Z",
      tournament: {
        slug: SLUG,
        name: "FC Example Cup",
        date: "2027-01-09",
        timezone: "Europe/Vienna",
      },
      teams: [],
      stages,
      groups: [],
      matches: [],
      visibility: this.visibility,
      state: { teams: [], stages, groups: [], matches: [], settings: {} },
      issues: [],
      conflicts: [],
      helperLinks: this.links,
      publishMissing: [],
    };
  }

  targets() {
    return {
      plan: PLAN,
      tv: `${PLAN}/tv`,
      tvSchedule: `${PLAN}/tv?ansicht=voll`,
      print: `${PLAN}/print`,
      embed: `${PLAN}/embed`,
      helpers: this.links
        .filter((l) => l.revokedAt === null)
        .map((l) => {
          const token = this.tokens.get(l.id);
          return { linkId: l.id, url: token === undefined ? null : `${ORIGIN}/h/${token}` };
        }),
    };
  }

  apply(command: Sent) {
    if (command.type === "rotateHelperLink") {
      const replaced = this.links.find((l) => l.id === command.replaces);
      if (replaced) replaced.revokedAt = "2027-01-09T10:00:00Z";
      this.addLink(String(command.label), command.field as number | undefined);
    }
    if (command.type === "revokeHelperLink") {
      const link = this.links.find((l) => l.id === command.linkId);
      if (link) link.revokedAt = "2027-01-09T10:00:00Z";
    }
    this.version += 1;
    return { ok: true, version: this.version };
  }
}

interface Open {
  fields?: number;
  visibility?: "draft" | "public";
  /** The page carries the addresses, as when it opened on the share step. */
  embedded?: boolean;
  navigator?: object;
  setUp?: (room: ShareRoom) => void;
  step?: string;
}

async function openShare(options: Open = {}) {
  vi.resetModules();
  const room = new ShareRoom(options.fields ?? 2, options.visibility ?? "public");
  options.setUp?.(room);
  const sent: Sent[] = [];
  const requests: string[] = [];
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init: { body?: string }) => {
    requests.push(path);
    const reply = (body: unknown) => ({ status: 200, json: async () => body });
    if (path.endsWith("/commands")) {
      const command = JSON.parse(init.body ?? "{}") as Sent;
      sent.push(command);
      return reply(room.apply(command));
    }
    if (path.endsWith("/share")) return reply(room.targets());
    return reply(room.snapshot());
  });
  const page = new FakeDocument({
    ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) },
    data: {
      "turnierwand-snapshot": room.snapshot(),
      "turnierwand-page": { slug: SLUG, role: "admin" },
      ...(options.embedded === false ? {} : { "turnierwand-share": room.targets() }),
    },
  });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("location", {
    pathname: `/admin/t/${SLUG}`,
    search: `?step=${options.step ?? "share"}`,
  });
  vi.stubGlobal("history", { pushState: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("navigator", options.navigator ?? {});
  vi.stubGlobal("confirm", (text: string) => {
    asked.push(text);
    return true;
  });
  vi.stubGlobal("document", page);
  await import("../public/js/admin.js");
  // Loads the page starts on its own finish before the test reads the page.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const step = page.slot("step");
  const byText = (tag: string, text: string, root = step) =>
    root.find((n) => n.tag === tag && n.text() === text);
  const row = (title: string) =>
    step.find(
      (n) => n.attrs.class === "share-row" && n.find((c) => c.tag === "h4")[0]?.text() === title,
    )[0];
  return {
    room,
    sent,
    requests,
    asked,
    step,
    byText,
    row,
    toast: () => page.body.text(),
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

const inputsOf = (node: FakeNode | undefined) => node?.find((n) => n.tag === "input") ?? [];
const qrLabelsOf = (node: FakeNode | undefined) =>
  node?.find((n) => n.tag === "svg").map((n) => n.attrs["aria-label"]) ?? [];

afterEach(() => {
  vi.unstubAllGlobals();
  FakeNode.selected = null;
});

describe("share step", () => {
  it("shows three cards by audience, in order, and folds the code for the club website", async () => {
    const page = await openShare();
    expect(page.step.find((n) => n.tag === "h3").map((n) => n.text())).toEqual([
      "Helfer je Feld",
      "Eltern und Zuschauer",
      "Fernseher in der Halle",
    ]);
    const [website] = page.step.find((n) => n.tag === "details");
    expect(website?.open).toBe(false);
    expect(website?.find((n) => n.tag === "summary")[0]?.text()).toBe("Für die Vereinswebseite");
    expect(website?.find((n) => n.tag === "textarea")[0]?.value).toContain(
      `<iframe src="${PLAN}/embed" title="FC Example Cup"`,
    );
    expect(page.step.text()).not.toContain("Einbettung");
  });

  it("gives parents the absolute address with QR code, WhatsApp, copy and the print page", async () => {
    const page = await openShare();
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-public");
    expect(inputsOf(card).map((n) => n.value)).toEqual([PLAN]);
    expect(qrLabelsOf(card)).toEqual([`QR-Code für ${PLAN}`]);
    expect(card?.text()).toContain("Per WhatsApp senden");
    expect(card?.text()).toContain("Kopieren");
    const [print] = page.byText("a", "Zum Ausdrucken", card);
    expect(print?.attrs.href).toBe(`${PLAN}/print`);
  });

  it("says that the parents' link works only after publishing, and where to publish", async () => {
    const page = await openShare({ visibility: "draft" });
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-public");
    expect(card?.text()).toContain("Der Link funktioniert erst, wenn du es veröffentlichst.");
    expect(page.byText("a", "Veröffentlichen", card)[0]?.attrs.href).toBe(
      `/admin/t/${SLUG}?step=publish`,
    );
  });

  it("tells what to do with the TV address and offers no WhatsApp for it", async () => {
    const page = await openShare();
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-tv");
    expect(card?.text()).toContain("Am Fernseher im Browser öffnen und Vollbild.");
    expect(inputsOf(card).map((n) => n.value)).toEqual([`${PLAN}/tv`]);
    expect(qrLabelsOf(card)).toEqual([`QR-Code für ${PLAN}/tv`]);
    expect(card?.text()).not.toContain("WhatsApp");
  });

  it("shows one row per field: its link with QR code and buttons, or the tap that makes it", async () => {
    const page = await openShare({ setUp: (room) => room.addLink("Feld 1", 1, "tok1") });
    const one = page.row("Feld 1");
    expect(inputsOf(one).map((n) => n.value)).toEqual([`${ORIGIN}/h/tok1`]);
    expect(qrLabelsOf(one)).toEqual([`QR-Code für ${ORIGIN}/h/tok1`]);
    for (const label of ["Per WhatsApp senden", "Kopieren", "Widerrufen"]) {
      expect(one?.text()).toContain(label);
    }
    expect(page.row("Feld 2")?.text()).toBe("Feld 2Link für Feld 2 erstellen");
  });

  it("makes the link of a field with one tap and shows it at once", async () => {
    const page = await openShare();
    await page.byText("button", "Link für Feld 2 erstellen")[0]?.fire("click");
    await page.settle();
    expect(page.sent.map(({ type, label, field }) => ({ type, label, field }))).toEqual([
      { type: "rotateHelperLink", label: "Feld 2", field: 2 },
    ]);
    expect(inputsOf(page.row("Feld 2")).map((n) => n.value)).toEqual([`${ORIGIN}/h/token-Feld 2`]);
  });

  it("revokes with one tap and a question that says what happens", async () => {
    const page = await openShare({ setUp: (room) => room.addLink("Feld 1", 1) });
    await page.byText("button", "Widerrufen", page.row("Feld 1"))[0]?.fire("click");
    await page.settle();
    expect(page.asked).toEqual([
      "Den Link Feld 1 widerrufen? Der Link funktioniert dann nicht mehr. Wer ihn hat, kann keine Ergebnisse mehr eintragen.",
    ]);
    expect(page.sent.map((c) => c.type)).toEqual(["revokeHelperLink"]);
    expect(page.row("Feld 1")?.text()).toBe("Feld 1Link für Feld 1 erstellen");
  });

  it("offers a new link in place of one it can no longer show", async () => {
    let lost = "";
    const page = await openShare({
      setUp: (room) => {
        lost = room.addLink("Feld 1", 1, null);
      },
    });
    const one = page.row("Feld 1");
    expect(one?.text()).toContain("Diesen Link kann turnierwand nicht mehr zeigen.");
    await page.byText("button", "Neuen Link erstellen", one)[0]?.fire("click");
    await page.settle();
    expect(page.sent).toMatchObject([
      { type: "rotateHelperLink", label: "Feld 1", field: 1, replaces: lost },
    ]);
  });

  it("lists links that belong to no field below the fields", async () => {
    const page = await openShare({
      setUp: (room) => room.addLink("Turnierleitung", undefined, "tl"),
    });
    expect(page.step.text()).toContain("Weitere Helferlinks");
    expect(inputsOf(page.row("Turnierleitung")).map((n) => n.value)).toEqual([`${ORIGIN}/h/tl`]);
  });

  it("loads the addresses with one request when the page did not bring them", async () => {
    const page = await openShare({ embedded: false });
    expect(page.requests).toEqual([`/api/v1/admin/tournaments/${SLUG}/share`]);
    expect(inputsOf(page.step).map((n) => n.value)).toContain(PLAN);
  });

  it("makes no request when the page brought the addresses", async () => {
    const page = await openShare();
    expect(page.requests).toEqual([]);
  });
});

describe("sending and copying a link", () => {
  it("opens the share sheet with text and address where the phone has one", async () => {
    const shared: object[] = [];
    const page = await openShare({
      navigator: { share: async (data: object) => void shared.push(data) },
    });
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-public");
    await page.byText("button", "Per WhatsApp senden", card)[0]?.fire("click");
    expect(shared).toEqual([{ text: "FC Example Cup: Spielplan und Ergebnisse live.", url: PLAN }]);
  });

  it("links to WhatsApp with text and address where there is no share sheet", async () => {
    const page = await openShare();
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-public");
    const [link] = page.byText("a", "Per WhatsApp senden", card);
    expect(link?.attrs.href ?? "no WhatsApp link").toMatch(/^https:\/\/wa\.me\/\?text=/);
    const href = new URL(link?.attrs.href ?? "");
    expect(href.origin).toBe("https://wa.me");
    expect(href.searchParams.get("text")).toBe(
      `FC Example Cup: Spielplan und Ergebnisse live.\n${PLAN}`,
    );
  });

  it("copies the address and says so in a short toast", async () => {
    const copied: string[] = [];
    const page = await openShare({
      navigator: { clipboard: { writeText: async (text: string) => void copied.push(text) } },
    });
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-tv");
    await page.byText("button", "Kopieren", card)[0]?.fire("click");
    expect(copied).toEqual([`${PLAN}/tv`]);
    expect(page.toast()).toBe("Link kopiert");
  });

  it("selects the address and asks for a long press when the browser refuses to copy", async () => {
    const page = await openShare({
      navigator: {
        clipboard: {
          writeText: async () => {
            throw new DOMException("not allowed", "NotAllowedError");
          },
        },
      },
    });
    const [card] = page.step.find((n) => n.attrs["aria-labelledby"] === "share-public");
    await page.byText("button", "Kopieren", card)[0]?.fire("click");
    expect(FakeNode.selected?.value).toBe(PLAN);
    expect(page.toast()).toBe("Bitte lange drücken und kopieren");
  });

  it("copies the code for the club website with its own toast", async () => {
    const copied: string[] = [];
    const page = await openShare({
      navigator: { clipboard: { writeText: async (text: string) => void copied.push(text) } },
    });
    const [website] = page.step.find((n) => n.tag === "details");
    await page.byText("button", "Kopieren", website)[0]?.fire("click");
    expect(copied[0]).toMatch(/^<iframe /);
    expect(page.toast()).toBe("Code kopiert");
  });
});

describe("publish step", () => {
  it("points to the share step instead of listing addresses", async () => {
    const page = await openShare({ step: "publish" });
    expect(page.step.text()).toContain(
      "Die Links für Eltern, Fernseher und Vereinswebseite stehen unter Teilen.",
    );
    expect(page.byText("a", "Teilen")[0]?.attrs.href).toBe(`/admin/t/${SLUG}?step=share`);
    expect(page.step.text()).not.toContain(`/t/${SLUG}`);
  });
});

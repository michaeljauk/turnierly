import { afterEach, describe, expect, it, vi } from "vitest";
import { uiCatalogJson } from "../src/i18n";
import { retryDelay, SHARE_RETRY_MS } from "../public/js/share.js";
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
  /** Links the share answer leaves out, as when another organiser made them a moment ago. */
  readonly unlisted = new Set<string>();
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
        .filter((l) => l.revokedAt === null && !this.unlisted.has(l.id))
        .map((l) => {
          const token = this.tokens.get(l.id);
          const field = l.field === undefined ? "" : `?field=${l.field}`;
          return { linkId: l.id, url: token === undefined ? null : `${ORIGIN}/h/${token}${field}` };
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
  /** Statuses of the answers to `GET .../share`, in order; 200 after the last one. */
  shareStatuses?: number[];
}

async function openShare(options: Open = {}) {
  vi.resetModules();
  const room = new ShareRoom(options.fields ?? 2, options.visibility ?? "public");
  options.setUp?.(room);
  const sent: Sent[] = [];
  const requests: string[] = [];
  const asked: string[] = [];
  const statuses = [...(options.shareStatuses ?? [])];
  // The wait before a new try is held back, so a test decides when it runs.
  // A wait that the page cancels is gone from the list, as in a browser.
  const retries: { id: number; run: () => void; ms: number }[] = [];
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let waits = 0;
  vi.stubGlobal("setTimeout", (run: () => void, ms?: number) => {
    if (ms !== undefined && [1, 2, 3, 4].some((n) => retryDelay(n) === ms)) {
      waits += 1;
      retries.push({ id: waits, run, ms });
      return waits;
    }
    return realSetTimeout(run, ms);
  });
  vi.stubGlobal("clearTimeout", (id: ReturnType<typeof setTimeout>) => {
    const at = retries.findIndex((r) => r.id === Number(id));
    if (at >= 0) retries.splice(at, 1);
    else realClearTimeout(id);
  });
  vi.stubGlobal("fetch", async (path: string, init: { body?: string }) => {
    requests.push(path);
    const reply = (body: unknown) => ({ status: 200, json: async () => body });
    if (path.endsWith("/commands")) {
      const command = JSON.parse(init.body ?? "{}") as Sent;
      sent.push(command);
      return reply(room.apply(command));
    }
    if (path.endsWith("/share")) {
      const status = statuses.shift() ?? 200;
      return status === 200 ? reply(room.targets()) : { status, json: async () => null };
    }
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
  const windowListeners = new Map<string, () => void>();
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: () => void) =>
      void windowListeners.set(type, listener),
  });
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
    notice: () => page.slot("notice").text(),
    retries,
    /** The organiser goes to another step with the back button. */
    goTo: (name: string) => {
      vi.stubGlobal("location", { pathname: `/admin/t/${SLUG}`, search: `?step=${name}` });
      windowListeners.get("popstate")?.();
    },
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

const appCss = Object.values(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;

/** The declarations of the first rule with exactly this selector. */
const rule = (selector: string) => {
  const at = appCss.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule ${selector}`);
  return appCss.slice(at, appCss.indexOf("}", at));
};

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
    expect(inputsOf(one).map((n) => n.value)).toEqual([`${ORIGIN}/h/tok1?field=1`]);
    expect(qrLabelsOf(one)).toEqual([`QR-Code für ${ORIGIN}/h/tok1?field=1`]);
    for (const label of ["Per WhatsApp senden", "Kopieren", "Widerrufen"]) {
      expect(one?.text()).toContain(label);
    }
    expect(page.row("Feld 2")?.text()).toBe("Feld 2Link für Feld 2 erstellen");
    expect(one?.text()).toContain("Zeigt nur dieses Feld");
  });

  it("makes the link of a field with one tap and shows it at once", async () => {
    const page = await openShare();
    await page.byText("button", "Link für Feld 2 erstellen")[0]?.fire("click");
    await page.settle();
    expect(page.sent.map(({ type, label, field }) => ({ type, label, field }))).toEqual([
      { type: "rotateHelperLink", label: "Feld 2", field: 2 },
    ]);
    expect(inputsOf(page.row("Feld 2")).map((n) => n.value)).toEqual([
      `${ORIGIN}/h/token-Feld 2?field=2`,
    ]);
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

  it("offers a new link in place of one the server cannot show, and still a revoke", async () => {
    let lost = "";
    const page = await openShare({
      setUp: (room) => {
        lost = room.addLink("Feld 1", 1, null);
      },
    });
    const one = page.row("Feld 1");
    expect(one?.text()).toContain("Diesen Link kann turnierwand nicht mehr zeigen.");
    expect(page.byText("button", "Widerrufen", one)).toHaveLength(1);
    await page.byText("button", "Neuen Link erstellen", one)[0]?.fire("click");
    await page.settle();
    expect(page.sent).toMatchObject([
      { type: "rotateHelperLink", label: "Feld 1", field: 1, replaces: lost },
    ]);
  });

  it("gives the revoke tap the full button height of 44 px", async () => {
    const page = await openShare({ setUp: (room) => void room.addLink("Feld 1", 1, "tok1") });
    const [revoke] = page.byText("button", "Widerrufen", page.row("Feld 1"));
    expect(revoke?.attrs.class).toBe("button ghost");
    expect(rule(".button,\nbutton.big")).toContain("min-height: 44px");
  });

  it("revokes a link that cannot be shown with the same question as any other", async () => {
    const page = await openShare({ setUp: (room) => void room.addLink("Feld 1", 1, null) });
    await page.byText("button", "Widerrufen", page.row("Feld 1"))[0]?.fire("click");
    await page.settle();
    expect(page.asked).toHaveLength(1);
    expect(page.sent.map((c) => c.type)).toEqual(["revokeHelperLink"]);
  });

  it("keeps older links apart: revoke only, with a line that says they keep working", async () => {
    const page = await openShare({
      setUp: (room) => {
        room.addLink("Feld 1", undefined, "old");
        room.addLink("Turnierleitung", undefined, "tl");
      },
    });
    expect(page.step.text()).toContain("Ältere Helferlinks");
    expect(page.step.text()).toContain(
      "Diese Links funktionieren weiter. Neue Links erstellst du oben je Feld.",
    );
    // The older link that names Field 1 does not fill the Field 1 row.
    expect(page.row("Feld 1")?.text()).toBe("Feld 1Link für Feld 1 erstellen");
    for (const title of ["Turnierleitung", "Feld 1"]) {
      const olderRows = page.step.find(
        (n) => n.attrs.class === "share-row" && n.find((c) => c.tag === "h4")[0]?.text() === title,
      );
      const older = olderRows.at(-1);
      expect(older?.find((n) => n.tag === "button").map((n) => n.text())).toEqual(["Widerrufen"]);
      expect(inputsOf(older)).toEqual([]);
    }
  });

  it("never makes a link without a field: no create button outside the field rows", async () => {
    const page = await openShare({
      setUp: (room) => room.addLink("Turnierleitung", undefined, "tl"),
    });
    const creating = page.step
      .find((n) => n.tag === "button")
      .map((n) => n.text())
      .filter((text) => text.startsWith("Link für") || text === "Neuen Link erstellen");
    expect(creating).toEqual(["Link für Feld 1 erstellen", "Link für Feld 2 erstellen"]);
  });

  it("shows a link that the loaded addresses lack as loading, with no new link to make", async () => {
    let missing = "";
    const page = await openShare({
      setUp: (room) => {
        missing = room.addLink("Feld 2", 2, "tok2");
        room.unlisted.add(missing);
      },
    });
    const two = page.row("Feld 2");
    expect(two?.text()).toContain("Der Link wird geladen.");
    expect(two?.text()).not.toContain("Neuen Link erstellen");
    expect(two?.text()).not.toContain("nicht mehr zeigen");
    expect(page.byText("button", "Widerrufen", two)).toHaveLength(1);
  });

  it("says that a failed load of the addresses is tried again, and shows them after the retry", async () => {
    const page = await openShare({
      embedded: false,
      shareStatuses: [503],
      setUp: (room) => void room.addLink("Feld 1", 1, "tok1"),
    });
    expect(page.notice()).toBe(
      "Die Links konnten nicht geladen werden. turnierwand versucht es gleich noch einmal.",
    );
    expect(page.step.text()).toContain("Lädt");
    expect(page.retries.map((r) => r.ms)).toEqual([SHARE_RETRY_MS]);
    page.retries[0]?.run();
    await page.settle();
    expect(page.requests.filter((r) => r.endsWith("/share"))).toHaveLength(2);
    expect(page.notice()).toBe("");
    expect(inputsOf(page.row("Feld 1")).map((n) => n.value)).toEqual([`${ORIGIN}/h/tok1?field=1`]);
  });

  it("stops asking, and leaves the notice of another step alone, once the organiser leaves the step", async () => {
    const page = await openShare({
      embedded: false,
      shareStatuses: [503, 503],
      setUp: (room) => void room.addLink("Feld 1", 1, "tok1"),
    });
    expect(page.notice()).toContain("Die Links konnten nicht geladen werden");
    page.goTo("results");
    expect(page.notice()).toBe("");
    expect(page.retries).toEqual([]);
    await page.settle();
    expect(page.requests.filter((r) => r.endsWith("/share"))).toHaveLength(1);
    expect(page.notice()).toBe("");
  });

  it("asks again when the organiser comes back to the step", async () => {
    const page = await openShare({
      embedded: false,
      shareStatuses: [503],
      setUp: (room) => void room.addLink("Feld 1", 1, "tok1"),
    });
    page.goTo("results");
    page.goTo("share");
    await page.settle();
    expect(page.requests.filter((r) => r.endsWith("/share"))).toHaveLength(2);
    expect(inputsOf(page.row("Feld 1")).map((n) => n.value)).toEqual([`${ORIGIN}/h/tok1?field=1`]);
  });

  it("waits longer after each failure and never offers a new link meanwhile", async () => {
    const page = await openShare({
      embedded: false,
      shareStatuses: [503, 0],
      setUp: (room) => void room.addLink("Feld 1", 1, "tok1"),
    });
    page.retries[0]?.run();
    await page.settle();
    expect(page.retries.map((r) => r.ms)).toEqual([SHARE_RETRY_MS, SHARE_RETRY_MS * 2]);
    expect(page.step.text()).not.toContain("Neuen Link erstellen");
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
    await page.byText("button", "Senden (z. B. WhatsApp)", card)[0]?.fire("click");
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
    const [link] = page.byText("a", "Teilen");
    expect(link?.attrs.href).toBe(`/admin/t/${SLUG}?step=share`);
    expect(link?.attrs.class).toBe("touch-link");
    expect(rule(".share-more,\n.touch-link")).toContain("min-height: 44px");
    expect(page.step.text()).not.toContain(`/t/${SLUG}`);
  });
});

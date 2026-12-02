import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_SLUG_STATE,
  slugFromName,
  slugProblem,
  typeName,
  typeSlug,
} from "../public/js/slug.js";
import { startProblem } from "../public/js/start-time.js";
import { uiCatalogJson } from "../src/i18n";
import { slugSchema } from "../src/tournament-room";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/** The address name of a new tournament: made from the name, checked with a plain German hint. */

describe("slugFromName", () => {
  it.each([
    ["Hallencup U11 2026", "hallencup-u11-2026"],
    ["Größe & Ärger: Süd-Cup!", "groesse-aerger-sued-cup"],
    ["  Café   Cup  ", "cafe-cup"],
    ["FC Example - Sommerturnier", "fc-example-sommerturnier"],
    ["***", ""],
  ])("turns %j into %j", (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
  });

  it("never makes an address the server refuses", () => {
    for (const name of ["a", "Ü", "x".repeat(200), "9 - 9", "ß ß ß", "Tor!Tor!Tor!"]) {
      const slug = slugFromName(name);
      if (slug !== "") expect(slugSchema.safeParse(slug).success, name).toBe(true);
    }
  });

  it("cuts a long name where no hyphen is left at the end", () => {
    const slug = slugFromName(`${"a".repeat(62)} bbbb`);
    expect(slug.length).toBeLessThanOrEqual(64);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("slugProblem", () => {
  it("accepts what the server accepts and names the problem of the rest", () => {
    expect(slugProblem("hallencup-2027")).toBeNull();
    expect(slugProblem("")).toBe("empty");
    expect(slugProblem("Hallencup")).toBe("characters");
    expect(slugProblem("halle cup")).toBe("characters");
    expect(slugProblem("-cup")).toBe("edges");
    expect(slugProblem("cup-")).toBe("edges");
    expect(slugProblem("a".repeat(65))).toBe("tooLong");
  });
});

describe("address while typing", () => {
  it("follows the name until the organiser edits it", () => {
    let state = typeName(EMPTY_SLUG_STATE, "Hallencup U11");
    expect(state.slug).toBe("hallencup-u11");
    state = typeSlug(state, "u11-cup");
    state = typeName(state, "Hallencup U11 2026");
    expect(state).toEqual({ name: "Hallencup U11 2026", slug: "u11-cup", edited: true });
  });

  it("follows the name again when the organiser empties the address", () => {
    let state = typeSlug(typeName(EMPTY_SLUG_STATE, "Hallencup"), "mein-cup");
    state = typeSlug(state, "");
    expect(state).toEqual({ name: "Hallencup", slug: "hallencup", edited: false });
  });
});

describe("startProblem", () => {
  it.each([
    [{ date: "2027-01-09", time: "09:00" }, null],
    [{ date: "", time: "09:00" }, "date"],
    [{ date: "2027-02-30", time: "09:00" }, "date"],
    [{ date: "09.01.2027", time: "09:00" }, "date"],
    [{ date: "2027-01-09", time: "" }, "time"],
    [{ date: "2027-01-09", time: "24:00" }, "time"],
    [{ date: "", time: "" }, "date"],
  ])("answers for %j", (start, expected) => {
    expect(startProblem(start)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------------------------
// The create form of the tournament list

const make = (tag: string, attrs: Record<string, string> = {}, ...children: FakeNode[]) => {
  const node = new FakeNode(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

/** The create form as the server renders it, reduced to what admin-list.js uses. */
function createForm() {
  const slugLabel = make(
    "label",
    { class: "slug-input", hidden: "" },
    make("input", { name: "slug" }),
  );
  const form = make(
    "form",
    { "data-form": "create" },
    make("input", { name: "name" }),
    make(
      "div",
      { class: "slug-field" },
      make("p", { "data-slot": "slug-preview" }),
      make("button", { type: "button", "data-action": "slug-change" }),
      slugLabel,
      make("p", { "data-slot": "slug-problem" }),
    ),
    make(
      "label",
      {},
      make("input", { name: "date", value: "2027-01-09" }),
      make("span", { "data-slot": "date-problem" }),
    ),
    make(
      "label",
      {},
      make("input", { name: "time", value: "09:00" }),
      make("span", { "data-slot": "time-problem" }),
    ),
    make("input", { name: "venue" }),
    make("p", { class: "form-status" }),
  );
  form.dataset.timeZone = "Europe/Vienna";
  return form;
}

describe("create form glue", () => {
  const requests: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let answer: { status: number; body: unknown } = { status: 200, body: {} };

  async function openList() {
    vi.resetModules();
    requests.length = 0;
    bodies.length = 0;
    answer = { status: 200, body: {} };
    FakeNode.focused = null;
    const form = createForm();
    const page = new FakeDocument({ ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) } });
    page.body.append(form);
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("document", page);
    vi.stubGlobal("location", { href: "", assign: () => {} });
    vi.stubGlobal("fetch", async (path: string, init: { body?: string }) => {
      requests.push(path);
      bodies.push(JSON.parse(init.body ?? "{}"));
      return { status: answer.status, json: async () => answer.body };
    });
    vi.stubGlobal(
      "FormData",
      class {
        get = (name: string) => form.find((n) => n.attrs.name === name)[0]?.value ?? null;
      },
    );
    await import("../public/js/admin-list.js");
    const control = (name: string) => form.find((n) => n.attrs.name === name)[0] as FakeNode;
    return {
      form,
      control,
      preview: () => form.find((n) => n.attrs["data-slot"] === "slug-preview")[0]?.text(),
      problem: () => form.find((n) => n.attrs["data-slot"] === "slug-problem")[0]?.text(),
      hint: (field: "date" | "time") =>
        form.find((n) => n.attrs["data-slot"] === `${field}-problem`)[0]?.text(),
      refuseWith: (status: number, code: string) => {
        answer = { status, body: { ok: false, code } };
      },
      slugField: () => form.find((n) => n.classes().includes("slug-input"))[0] as FakeNode,
      type: async (name: string, value: string) => {
        control(name).value = value;
        await control(name).fire("input");
      },
    };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("fills the address from the name while the organiser types, as a preview", async () => {
    const page = await openList();
    expect(page.preview()).toBe("Adresse des Plans: /t/…");
    await page.type("name", "Hallencup U11 2026");
    expect(page.preview()).toBe("Adresse des Plans: /t/hallencup-u11-2026");
    expect(page.control("slug").value).toBe("hallencup-u11-2026");
    expect(page.slugField().hidden).toBe(true);
  });

  it("shows the address field when the organiser wants to change it, and keeps that address", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    const change = page.form.find((n) => n.attrs["data-action"] === "slug-change")[0] as FakeNode;
    await change.fire("click");
    expect(page.slugField().hidden).toBe(false);
    await page.type("slug", "mein-cup");
    await page.type("name", "Hallencup U11");
    expect(page.preview()).toBe("Adresse des Plans: /t/mein-cup");
  });

  it("refuses a wrong address with a hint that says what is allowed, and sends nothing", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.type("slug", "Mein Cup!");
    expect(page.problem()).toBe(
      "In der Adresse sind nur Kleinbuchstaben, Ziffern und Bindestriche erlaubt, zum Beispiel hallencup-2027.",
    );
    await page.form.fire("submit");
    expect(requests).toEqual([]);
  });

  it.each(["slugTaken", "exists"])(
    "shows the address field again when the server says %s",
    async (code) => {
      const page = await openList();
      await page.type("name", "Hallencup");
      expect(page.slugField().hidden).toBe(true);
      page.refuseWith(409, code);
      await page.form.fire("submit");
      expect(requests).toHaveLength(1);
      expect(page.slugField().hidden).toBe(false);
    },
  );

  it("keeps the address field hidden when the server refuses for another reason", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    page.refuseWith(422, "invalidState");
    await page.form.fire("submit");
    expect(page.slugField().hidden).toBe(true);
  });

  it.each([
    ["date", ""],
    ["time", ""],
  ] as const)(
    "says what to do when the %s is empty, focuses it and sends nothing",
    async (field, value) => {
      const page = await openList();
      await page.type("name", "Hallencup");
      await page.type(field, value);
      await page.form.fire("submit");
      expect(requests).toEqual([]);
      expect(page.hint(field)).toContain("fehlt.");
      expect(FakeNode.focused).toBe(page.control(field));
      const other = field === "date" ? "time" : "date";
      expect(page.hint(other)).toBe("");
    },
  );

  it("marks the wrong field and no other, and takes the mark away when the organiser types", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.type("time", "");
    await page.form.fire("submit");
    expect(page.control("time").attrs["aria-invalid"]).toBe("true");
    expect(page.control("date").attrs["aria-invalid"]).toBe("false");
    await page.type("time", "10:00");
    expect(page.control("time").attrs["aria-invalid"]).toBe("false");
  });

  it("marks the address field when the address is wrong", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.type("slug", "Mein Cup!");
    expect(page.control("slug").attrs["aria-invalid"]).toBe("true");
    expect(page.control("name").attrs["aria-invalid"]).toBe("false");
  });

  it("creates the tournament in the time zone that the form names", async () => {
    const page = await openList();
    page.form.dataset.timeZone = "Europe/Berlin";
    await page.type("name", "Hallencup");
    await page.form.fire("submit");
    expect(bodies[0]).toMatchObject({
      settings: { timezone: "Europe/Berlin" },
    });
  });

  it("takes the hint away when the organiser types in the field", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.type("date", "");
    await page.form.fire("submit");
    await page.type("date", "2027-01-10");
    expect(page.hint("date")).toBe("");
  });

  it("sends the start from the date and the time of the form", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.type("date", "2027-02-03");
    await page.type("time", "10:30");
    await page.form.fire("submit");
    expect(bodies[0]).toMatchObject({
      date: "2027-02-03",
      settings: { startAt: "2027-02-03T10:30" },
    });
  });

  it("creates the tournament with the address made from the name", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.form.fire("submit");
    expect(requests).toEqual(["/api/v1/admin/tournaments"]);
  });
});

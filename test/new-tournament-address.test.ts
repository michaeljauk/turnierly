import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_SLUG_STATE,
  slugFromName,
  slugProblem,
  typeName,
  typeSlug,
} from "../public/js/slug.js";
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
  return make(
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
    make("input", { name: "date", value: "2027-01-09" }),
    make("input", { name: "time", value: "09:00" }),
    make("input", { name: "venue" }),
    make("p", { class: "form-status" }),
  );
}

describe("create form glue", () => {
  const requests: string[] = [];

  async function openList() {
    vi.resetModules();
    requests.length = 0;
    const form = createForm();
    const page = new FakeDocument({ ui: { locale: "de", ui: JSON.parse(uiCatalogJson("de")) } });
    page.body.append(form);
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("document", page);
    vi.stubGlobal("location", { href: "" });
    vi.stubGlobal("fetch", async (path: string) => {
      requests.push(path);
      return { status: 200, json: async () => ({}) };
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

  it("creates the tournament with the address made from the name", async () => {
    const page = await openList();
    await page.type("name", "Hallencup");
    await page.form.fire("submit");
    expect(requests).toEqual(["/api/v1/admin/tournaments"]);
  });
});

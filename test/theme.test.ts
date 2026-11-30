import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { LOCALES, uiCatalogJson, uiFor } from "../src/i18n";
import { VOICES } from "../src/i18n/voice";
import { DIRECTIONS, parseHex, themeCss, themeOf } from "../src/pages/theme";
import { ORIGIN } from "./helpers/api";

const get = (path: string) => exports.default.fetch(new Request(`${ORIGIN}${path}`));

describe("brand directions and club colour", () => {
  it("reads a club colour only as six hex digits", () => {
    expect(parseHex("#4169E1")).toBe("4169e1");
    expect(parseHex("4169e1")).toBe("4169e1");
    for (const bad of ["", "#fff", "red", "4169e1;}body{", "#4169e1x", "41;}e1", undefined]) {
      expect(parseHex(bad)).toBeNull();
    }
  });

  it("takes the preview parameter before the setting, and the setting before the default", () => {
    const none = () => undefined;
    expect(themeOf({}, none)).toEqual({ direction: "b", primary: null });
    expect(themeOf({ UI_DIRECTION: "a", THEME_PRIMARY: "#4169E1" }, none)).toEqual({
      direction: "a",
      primary: "4169e1",
    });
    const query = (name: string) => ({ direction: "c", primary: "112233" })[name];
    expect(themeOf({ UI_DIRECTION: "a", THEME_PRIMARY: "#4169E1" }, query)).toEqual({
      direction: "c",
      primary: "112233",
    });
    expect(themeOf({ UI_DIRECTION: "z" }, () => "x")).toEqual({ direction: "b", primary: null });
  });

  it("darkens a light club colour until its text reads on white", () => {
    const css = themeCss("ffd400");
    const strong = /--primary-strong: #([0-9a-f]{6});/.exec(css)?.[1];
    expect(strong).toBeDefined();
    expect(strong).not.toBe("ffd400");
    expect(css).toContain("--on-primary: #10141c;");
    expect(themeCss("4169e1")).toContain("--on-primary: #ffffff;");
  });

  it("keeps every text colour at 4.5:1 for colours that fail a white-only check", () => {
    // Own WCAG 2 arithmetic, independent of theme.ts.
    const rgb = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lum = (h: string) => {
      const [r, g, b] = rgb(h).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
      return (x + 0.05) / (y + 0.05);
    };
    const token = (css: string, name: string) => {
      const value = new RegExp(`--${name}: #([0-9a-f]{6});`).exec(css)?.[1];
      if (!value) throw new Error(`no --${name} in ${css}`);
      return value;
    };
    const colours = ["e07b00", "f59e0b", "ff6600", "808080", "ef4444", "14b8a6", "22c55e"];
    // 7a7a7a: neither white (4.29) nor near black (4.33) reaches 4.5 on it.
    for (const colour of [...colours, "7a7a7a", "4169e1", "ffd400", "000000", "ffffff"]) {
      const css = themeCss(colour);
      const strong = token(css, "primary-strong");
      const soft = token(css, "primary-soft");
      const fill = token(css, "primary");
      const text = token(css, "on-primary");
      expect({ colour, onWhite: ratio(strong, "ffffff") >= 4.5 }).toEqual({
        colour,
        onWhite: true,
      });
      expect({ colour, onSoft: ratio(strong, soft) >= 4.5 }).toEqual({ colour, onSoft: true });
      expect({ colour, onFill: ratio(text, fill) >= 4.5 }).toEqual({ colour, onFill: true });
    }
    // A colour that already reads keeps its fill unchanged.
    expect(token(themeCss("4169e1"), "primary")).toBe("4169e1");
    expect(token(themeCss("7a7a7a"), "primary")).not.toBe("7a7a7a");
  });

  it("serves the colour sheet and refuses anything that is not a colour", async () => {
    const ok = await get("/theme.css?p=4169e1");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/css");
    expect(await ok.text()).toContain("--primary: #4169e1;");
    const bad = await get("/theme.css?p=4169e1%7D");
    expect(bad.status).toBe(404);
  });

  it("keeps valid preview parameters in links inside the site, and drops invalid ones", async () => {
    const preview = await (await get("/login?direction=a&primary=%234169E1")).text();
    expect(preview).toContain('class="brand" href="/?direction=a&amp;primary=4169e1"');
    const english = await (await get("/login?lang=en&direction=c")).text();
    expect(english).toContain('class="brand" href="/?lang=en&amp;direction=c"');
    const invalid = await (await get("/login?direction=z&primary=4169e1x")).text();
    expect(invalid).toContain('class="brand" href="/"');
  });

  it("marks the page with its direction and links the colour sheet only when a colour is set", async () => {
    const plain = await (await get("/login")).text();
    expect(plain).toContain('data-direction="b"');
    expect(plain).not.toContain("/theme.css");
    const preview = await (await get("/login?direction=a&primary=%234169E1")).text();
    expect(preview).toContain('data-direction="a"');
    expect(preview).toContain('href="/theme.css?p=4169e1"');
    expect(preview).not.toContain(" style=");
  });

  it("words the pages in the voice of the direction, for the server and the browser", async () => {
    expect(uiFor("de", "a").helper.finish).toBe("Abpfiff");
    expect(uiFor("de", "b").helper.finish).toBe("Beenden");
    expect(uiFor("en", "c").plan.liveNow).toBe("Live");
    expect(JSON.parse(uiCatalogJson("de", "a")).helper.start).toBe("Anpfiff");
    const home = await (await get("/?direction=a")).text();
    expect(home).toContain("Anpfiff, Tor, Tabelle.");
  });

  it("changes only texts that exist, with no em dash", () => {
    const keys = (o: object, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
      );
    for (const direction of DIRECTIONS) {
      for (const locale of LOCALES) {
        const base = new Set(keys(uiFor(locale, "b")));
        const patch = keys(VOICES[direction][locale]);
        expect(patch.filter((k) => !base.has(k))).toEqual([]);
        expect(JSON.stringify(VOICES[direction][locale])).not.toContain(
          String.fromCharCode(0x2014),
        );
      }
    }
  });
});

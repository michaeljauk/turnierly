import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { parseHex, primaryOf, themeCss } from "../src/pages/theme";
import { ORIGIN } from "./helpers/api";

const get = (path: string) => exports.default.fetch(new Request(`${ORIGIN}${path}`));

/** The page style sheet as text, read by Vite at test time. */
const [appCss = ""] = Object.values(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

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

describe("club colour", () => {
  it("reads a club colour only as six hex digits", () => {
    expect(parseHex("#4169E1")).toBe("4169e1");
    expect(parseHex("4169e1")).toBe("4169e1");
    for (const bad of ["", "#fff", "red", "4169e1;}body{", "#4169e1x", "41;}e1", undefined]) {
      expect(parseHex(bad)).toBeNull();
    }
  });

  it("takes the preview parameter before the setting", () => {
    const none = () => undefined;
    expect(primaryOf({}, none)).toBeNull();
    expect(primaryOf({ THEME_PRIMARY: "#4169E1" }, none)).toBe("4169e1");
    expect(primaryOf({ THEME_PRIMARY: "#4169E1" }, () => "112233")).toBe("112233");
    expect(primaryOf({ THEME_PRIMARY: "nope" }, () => "x")).toBeNull();
  });

  it("keeps every text colour at 4.5:1, also for colours that fail a white-only check", () => {
    // e07b00 to 22c55e failed on the soft tint; 7a7a7a has no text colour at 4.5:1 on it;
    // ffd400, f59e0b, 22c55e and ffffff failed on hover; ffffff and b6e48a on the light grey.
    const colours = ["e07b00", "f59e0b", "ff6600", "808080", "ef4444", "14b8a6", "22c55e"];
    const more = ["7a7a7a", "ffd400", "b6e48a", "fef7d4", "fffe31", "4169e1", "000000", "ffffff"];
    const surface2 = "f6f7f9";
    for (const colour of [...colours, ...more]) {
      const css = themeCss(colour);
      const strong = token(css, "primary-strong");
      const checks = {
        strongOnWhite: ratio(strong, "ffffff") >= 4.5,
        strongOnSoft: ratio(strong, token(css, "primary-soft")) >= 4.5,
        strongOnGrey: ratio(strong, surface2) >= 4.5,
        textOnFill: ratio(token(css, "on-primary"), token(css, "primary")) >= 4.5,
        textOnHover: ratio(token(css, "on-primary-hover"), token(css, "primary-hover")) >= 4.5,
        edgeVisible: ratio(token(css, "primary-edge"), "ffffff") >= 1.5,
      };
      expect({ colour, ...checks }).toEqual({
        colour,
        strongOnWhite: true,
        strongOnSoft: true,
        strongOnGrey: true,
        textOnFill: true,
        textOnHover: true,
        edgeVisible: true,
      });
    }
    // A colour that already reads keeps its fill; one that does not gets a darker fill.
    expect(token(themeCss("4169e1"), "primary")).toBe("4169e1");
    expect(token(themeCss("7a7a7a"), "primary")).not.toBe("7a7a7a");
    expect(token(themeCss("4169e1"), "on-primary")).toBe("ffffff");
    expect(token(themeCss("ffd400"), "on-primary")).toBe("121a2c");
  });

  it("serves the colour sheet and refuses anything that is not a colour", async () => {
    const ok = await get("/theme.css?p=4169e1");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/css");
    expect(await ok.text()).toContain("--primary: #4169e1;");
    const bad = await get("/theme.css?p=4169e1%7D");
    expect(bad.status).toBe(404);
  });

  it("links the colour sheet only when a colour is set", async () => {
    const plain = await (await get("/login")).text();
    expect(plain).not.toContain("/theme.css");
    expect(plain).not.toContain("data-direction");
    const preview = await (await get("/login?primary=%234169E1")).text();
    expect(preview).toContain('href="/theme.css?p=4169e1"');
    expect(preview).not.toContain(" style=");
  });

  it("keeps a valid colour preview in links inside the site, and drops an invalid one", async () => {
    const preview = await (await get("/login?primary=%234169E1")).text();
    expect(preview).toContain('class="brand" href="/?primary=4169e1"');
    const english = await (await get("/login?lang=en&primary=4169e1")).text();
    expect(english).toContain('class="brand" href="/?lang=en&amp;primary=4169e1"');
    const invalid = await (await get("/login?primary=4169e1x&direction=a")).text();
    expect(invalid).toContain('class="brand" href="/"');
  });

  it("shows the scoreboard mark and the brand voice", async () => {
    const home = await (await get("/")).text();
    expect(home).toContain('class="brand-mark"');
    expect(home).toContain("Anpfiff, Tor, Tabelle.");
    expect(home).not.toContain(String.fromCharCode(0x2014));
  });
});

describe("page ground and edges", () => {
  it("keeps the page ground near white", () => {
    const paper = token(appCss, "paper");
    for (const channel of rgb(paper)) expect(channel).toBeGreaterThanOrEqual(0xf8);
  });

  it("keeps field and control edges at 3:1 on every ground", () => {
    const css = appCss;
    const edge = token(css, "line-strong");
    for (const ground of ["paper", "surface", "surface-2"]) {
      expect(ratio(edge, token(css, ground))).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the border of every button and field at 3:1, with and without a club colour", () => {
    const rules = appCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
    const used = new Set<string>();
    for (const [, selector = "", body = ""] of rules) {
      const control = /button|input|select|textarea|\.chip|\.sortable/.test(selector);
      if (!control || /:hover|:disabled/.test(selector)) continue;
      for (const m of body.matchAll(/border(?:-color)?:[^;]*var\(--([a-z0-9-]+)\)/g))
        used.add(m[1] ?? "");
    }
    expect(used).toContain("line-strong");
    for (const theme of ["", themeCss("4169e1")]) {
      for (const name of used) {
        const edge = token(theme + appCss, name);
        for (const ground of ["ffffff", token(appCss, "paper")]) {
          expect({ name, theme: theme !== "", ok: ratio(edge, ground) >= 3 }).toEqual({
            name,
            theme: theme !== "",
            ok: true,
          });
        }
      }
    }
  });
});

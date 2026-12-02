import { Hono } from "hono";
import type { AppEnv } from "../http";
import { markIcon } from "./brand-icon";

/**
 * Club colour of the pages.
 *
 * A club sets only its primary colour: `THEME_PRIMARY`, or `?primary=` for a preview on one
 * request. Everything else is the turnierwand brand. The colour reaches the page as a small style
 * sheet, `/theme.css?p=<hex>`, because the Content Security Policy allows no inline styles.
 */
const HEX = /^#?([0-9a-f]{6})$/i;

/** "4169e1" from "#4169E1" or "4169e1"; null for anything else. */
export function parseHex(value: string | undefined): string | null {
  const match = HEX.exec((value ?? "").trim());
  return match?.[1] ? match[1].toLowerCase() : null;
}

/** Club colour of a request: preview parameter, then setting, else null (the brand colour). */
export function primaryOf(
  env: { THEME_PRIMARY?: string },
  query: (name: string) => string | undefined,
): string | null {
  return parseHex(query("primary")) ?? parseHex(env.THEME_PRIMARY);
}

type Rgb = [number, number, number];

const toRgb = (hex: string): Rgb => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const toHex = (rgb: Rgb): string =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** Relative luminance after WCAG 2. */
function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  [0, 1, 2].map((i) => (a[i] as number) * (1 - t) + (b[i] as number) * t) as Rgb;

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** A colour as the page gets it: rounded to whole channel values. */
const rounded = (rgb: Rgb): Rgb => toRgb(toHex(rgb).slice(1));

/** Text on a fill: white or near black, whichever reads better, and its contrast. */
/** The ink of the brand (#121a2c in app.css). */
const INK: Rgb = [18, 26, 44];
function textOn(fill: Rgb): { text: Rgb; ratio: number } {
  const onWhite = contrast(fill, WHITE);
  const onInk = contrast(fill, INK);
  return onWhite >= onInk ? { text: WHITE, ratio: onWhite } : { text: INK, ratio: onInk };
}

/** The light grey of small fills (tags, disabled buttons) in app.css. Text must read on it too. */
const SURFACE_2: Rgb = [246, 247, 249];

/** `rgb` darkened in small steps until `ok` holds. Bounded, so it always ends. */
function darkenUntil(rgb: Rgb, ok: (c: Rgb) => boolean): Rgb {
  let out = rgb;
  for (let step = 0; step < 40 && !ok(out); step++) out = rounded(mix(out, BLACK, 0.06));
  return out;
}

/**
 * The colour tokens of a club colour.
 *
 * - `--primary` is the fill of buttons and markers. If neither white nor near black reaches
 *   4.5:1 on the club colour (mid greys and oranges), the fill is darkened until one does.
 * - `--on-primary` is the text on `--primary`.
 * - `--primary-hover` and `--on-primary-hover` are the fill and text of a hovered button: a
 *   darker fill with its own text colour, again at 4.5:1.
 * - `--primary-strong` is for links and small text: at 4.5:1 on white, on `--primary-soft` (the
 *   tint behind outline buttons and chips) and on the light grey of small fills.
 * - `--primary-edge` is the border of a filled button. A very light club colour (white) gets a
 *   darker edge, so the button does not vanish on the white page.
 */
/** The fill of buttons for a club colour: darkened until its text reaches 4.5:1. */
const actionFill = (base: Rgb): Rgb => darkenUntil(base, (c) => textOn(c).ratio >= 4.5);

export function themeCss(hex: string): string {
  const base = toRgb(hex);
  const soft = rounded(mix(base, WHITE, 0.88));
  const fill = actionFill(base);
  const hover = darkenUntil(rounded(mix(fill, BLACK, 0.12)), (c) => textOn(c).ratio >= 4.5);
  const strong = darkenUntil(
    base,
    (c) => contrast(c, WHITE) >= 4.5 && contrast(c, soft) >= 4.5 && contrast(c, SURFACE_2) >= 4.5,
  );
  const edge = contrast(fill, WHITE) >= 1.5 ? fill : strong;
  return [
    ":root {",
    `  --primary: ${toHex(fill)};`,
    `  --on-primary: ${toHex(textOn(fill).text)};`,
    `  --primary-hover: ${toHex(hover)};`,
    `  --on-primary-hover: ${toHex(textOn(hover).text)};`,
    `  --primary-strong: ${toHex(strong)};`,
    `  --primary-soft: ${toHex(soft)};`,
    `  --primary-line: ${toHex(mix(base, WHITE, 0.6))};`,
    `  --primary-edge: ${toHex(edge)};`,
    "}",
    "",
  ].join("\n");
}

/** The tab icon in a club colour: the board takes the colour that buttons have. */
export function clubIcon(hex: string): string {
  return markIcon(toHex(actionFill(toRgb(hex))));
}

/**
 * `/theme.css?p=<hex>` and `/icon.svg?p=<hex>`. The address names the colour, so the answer
 * never changes. Without a club colour, pages use the static `/favicon.svg`.
 */
export const theme = new Hono<AppEnv>();

theme.get("/icon.svg", (c) => {
  const hex = parseHex(c.req.query("p"));
  if (!hex) return c.text("no colour\n", 404);
  return c.body(clubIcon(hex), 200, {
    "Content-Type": "image/svg+xml",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
});

theme.get("/theme.css", (c) => {
  const hex = parseHex(c.req.query("p"));
  if (!hex) return c.text("/* no colour */\n", 404, { "Content-Type": "text/css" });
  return c.body(themeCss(hex), 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
});

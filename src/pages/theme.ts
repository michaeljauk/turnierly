import { Hono } from "hono";
import type { AppEnv } from "../http";

/**
 * Brand direction and club colour of the pages.
 *
 * A direction is one complete brand of turnierwand: wordmark, colours, type and the voice of the
 * page texts. `UI_DIRECTION` picks it for a deployment; `?direction=` overrides it on one request
 * for a preview. A club sets only its primary colour (`THEME_PRIMARY`, or `?primary=` for a
 * preview). The colour reaches the page as a small style sheet, `/theme.css?p=<hex>`, because the
 * Content Security Policy allows no inline styles.
 */
export const DIRECTIONS = ["a", "b", "c"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const DEFAULT_DIRECTION: Direction = "b";

const HEX = /^#?([0-9a-f]{6})$/i;

export function isDirection(value: string | undefined): value is Direction {
  return (DIRECTIONS as readonly string[]).includes(value ?? "");
}

/** "4169e1" from "#4169E1" or "4169e1"; null for anything else. */
export function parseHex(value: string | undefined): string | null {
  const match = HEX.exec((value ?? "").trim());
  return match?.[1] ? match[1].toLowerCase() : null;
}

interface ThemeSettings {
  UI_DIRECTION?: string;
  THEME_PRIMARY?: string;
}

/** Direction and primary colour of a request: preview parameter, then setting, then default. */
export function themeOf(
  env: ThemeSettings,
  query: (name: string) => string | undefined,
): { direction: Direction; primary: string | null } {
  const asked = query("direction");
  const configured = env.UI_DIRECTION?.trim();
  const direction = isDirection(asked)
    ? asked
    : isDirection(configured)
      ? configured
      : DEFAULT_DIRECTION;
  const primary = parseHex(query("primary")) ?? parseHex(env.THEME_PRIMARY);
  return { direction, primary };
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

/**
 * The colour tokens of a club colour. `--primary-strong` is the colour darkened until text in it
 * reaches 4.5:1 on white, for links and small text. `--on-primary` is white or near black,
 * whichever reads better on the colour.
 */
export function themeCss(hex: string): string {
  const base = toRgb(hex);
  let strong = base;
  for (let step = 0; step < 20 && contrast(strong, WHITE) < 4.5; step++) {
    strong = mix(strong, BLACK, 0.08);
  }
  const ink: Rgb = [16, 20, 28];
  const onPrimary = contrast(base, WHITE) >= contrast(base, ink) ? "#ffffff" : toHex(ink);
  return [
    ":root[data-direction] {",
    `  --primary: ${toHex(base)};`,
    `  --primary-strong: ${toHex(strong)};`,
    `  --primary-soft: ${toHex(mix(base, WHITE, 0.88))};`,
    `  --primary-line: ${toHex(mix(base, WHITE, 0.6))};`,
    `  --on-primary: ${onPrimary};`,
    "}",
    "",
  ].join("\n");
}

/** `/theme.css?p=<hex>`. The address names the colour, so the answer never changes. */
export const theme = new Hono<AppEnv>();

theme.get("/theme.css", (c) => {
  const hex = parseHex(c.req.query("p"));
  if (!hex) return c.text("/* no colour */\n", 404, { "Content-Type": "text/css" });
  return c.body(themeCss(hex), 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
});

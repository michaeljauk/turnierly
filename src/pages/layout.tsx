import type { Context } from "hono";
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { type AppEnv, contentSecurityPolicy } from "../http";
import { format, isLocale, type Locale, type Messages, uiCatalogJson, uiFor } from "../i18n";
import { Lockup } from "./brand";
import { type Direction, isDirection, parseHex, themeOf } from "./theme";

/**
 * The page layer. Pages are thin server-rendered shells: the Worker renders the frame and puts
 * the room's snapshot JSON into the page unparsed, and small browser modules in `public/js/`
 * render the plan from it. A page request stays far below 10 ms CPU this way.
 *
 * Content Security Policy: `contentSecurityPolicy` in http.ts. Data blocks
 * (`type="application/json"`) are not executed, so they need no `unsafe-inline`.
 */
export interface PageContext {
  locale: Locale;
  t: Messages["ui"];
  /** Fills `{slot}`s in a page text. */
  f: (template: string, values?: Record<string, string | number>) => string;
  /** Brand direction of the page (see theme.ts). */
  direction: Direction;
  /** Club colour as six hex digits, or null for the colour of the direction. */
  primary: string | null;
  /**
   * The valid preview parameters of this request (`direction=a&primary=4169e1`), or "". Links
   * inside the site carry them, so a preview survives navigation.
   */
  preview: string;
}

/** Locale from `?lang=`, German by default. Direction and club colour from theme.ts. */
export function pageContext(c: Context<AppEnv>): PageContext {
  const lang = c.req.query("lang");
  const locale: Locale = isLocale(lang) ? lang : "de";
  const { direction, primary } = themeOf(c.env, (name) => c.req.query(name));
  const preview = new URLSearchParams();
  const askedDirection = c.req.query("direction");
  if (isDirection(askedDirection)) preview.set("direction", askedDirection);
  const askedPrimary = parseHex(c.req.query("primary"));
  if (askedPrimary) preview.set("primary", askedPrimary);
  return {
    locale,
    t: uiFor(locale, direction),
    f: (template, values) => format(locale, template, values),
    direction,
    primary,
    preview: preview.toString(),
  };
}

/** JSON that is safe inside a `<script type="application/json">` block. */
export function scriptJson(json: string): string {
  return json.replaceAll("<", "\\u003c");
}

export interface DocumentProps {
  ctx: PageContext;
  title: string;
  /** Class on `<body>`, e.g. "tv". */
  bodyClass?: string;
  /** Extra style sheets after `/css/app.css`. */
  styles?: string[];
  /** The page module in `/js/`. */
  script?: string;
  /**
   * Page data for the module: id of the data block and its JSON text. `Document` escapes every
   * block with `scriptJson`, so a page cannot forget it.
   */
  data?: Record<string, string>;
  /** The link to the same page in the other language. Omit on pages that do not need it. */
  langSwitch?: boolean;
  /** Path and query of this page, for the language switch. */
  path?: string;
  children?: Child;
}

/** Same URL with `lang` set to the other locale. */
function otherLanguageHref(path: string, locale: Locale): string {
  const url = new URL(path, "https://x.invalid");
  if (locale === "de") url.searchParams.set("lang", "en");
  else url.searchParams.delete("lang");
  return `${url.pathname}${url.search}`;
}

export function Document(props: DocumentProps) {
  const { ctx } = props;
  return (
    <html lang={ctx.locale} data-direction={ctx.direction}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <meta name="referrer" content="no-referrer" />
        <title>{props.title}</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/css/app.css" />
        {ctx.primary ? <link rel="stylesheet" href={`/theme.css?p=${ctx.primary}`} /> : null}
        {(props.styles ?? []).map((href) => (
          <link rel="stylesheet" href={href} />
        ))}
        <script
          type="application/json"
          id="turnierwand-ui"
          dangerouslySetInnerHTML={{
            __html: scriptJson(
              `{"locale":"${ctx.locale}","ui":${uiCatalogJson(ctx.locale, ctx.direction)}}`,
            ),
          }}
        />
        {Object.entries(props.data ?? {}).map(([id, json]) => (
          <script
            type="application/json"
            id={id}
            dangerouslySetInnerHTML={{ __html: scriptJson(json) }}
          />
        ))}
        {props.script ? <script type="module" src={`/js/${props.script}`} /> : null}
      </head>
      <body class={props.bodyClass}>
        <a class="skip" href="#main">
          {ctx.t.common.skipToContent}
        </a>
        {props.children}
        {props.langSwitch && props.path ? (
          <footer class="page-footer">
            <span class="footer-brand">
              <Lockup direction={ctx.direction} size={20} />
            </span>
            <a
              href={otherLanguageHref(props.path, ctx.locale)}
              hreflang={ctx.locale === "de" ? "en" : "de"}
            >
              {ctx.t.common.otherLanguage}
            </a>
          </footer>
        ) : null}
      </body>
    </html>
  );
}

/** Renders a page with the doctype and the page headers. */
export function renderPage(
  c: Context<AppEnv>,
  page: Child,
  options: { status?: 200 | 404; frameAncestors?: "'none'" | "*"; cache?: string } = {},
): Response | Promise<Response> {
  c.header("Content-Security-Policy", contentSecurityPolicy(options.frameAncestors));
  c.header("Cache-Control", options.cache ?? "no-store");
  return c.html(
    <>
      {raw("<!doctype html>")}
      {page}
    </>,
    options.status ?? 200,
  );
}

/** The 404 page for unknown and draft tournaments and dead helper links. */
export function notFound(c: Context<AppEnv>, ctx: PageContext): Response | Promise<Response> {
  return renderPage(
    c,
    <Document ctx={ctx} title={ctx.t.common.notFoundTitle}>
      <main id="main" class="page narrow">
        <h1>{ctx.t.common.notFoundTitle}</h1>
        <p>{ctx.t.common.notFoundText}</p>
        <p>
          <a href={ctx.locale === "de" ? "/" : "/?lang=en"}>{ctx.t.common.backHome}</a>
        </p>
      </main>
    </Document>,
    { status: 404 },
  );
}

/** "Sa., 9. Jänner 2027" from "2027-01-09". Austrian German month names for German. */
export function formatDate(locale: Locale, date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Intl.DateTimeFormat(locale === "de" ? "de-AT" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

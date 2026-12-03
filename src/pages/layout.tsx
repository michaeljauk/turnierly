/**
 * The page layer. Pages are thin server-rendered shells: the Worker renders the frame and puts
 * the room's snapshot JSON into the page unparsed, and small browser modules in `public/js/`
 * render the plan from it. A page request stays far below 10 ms CPU this way.
 *
 * Content Security Policy: `contentSecurityPolicy` in http.ts. Data blocks
 * (`type="application/json"`) are not executed, so they need no `unsafe-inline`.
 */

import type { Context } from "hono";
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { assetPath, BUILD, MODULE_GRAPH } from "../assets";
import { type AppEnv, contentSecurityPolicy } from "../http";
import { format, isLocale, type Locale, messagesFor, uiCatalogJson } from "../i18n";
import { Lockup } from "./brand";
import type { PageContext } from "./context";
import { HomeBoard } from "./home-board";
import { parseHex, primaryOf } from "./theme";

export type { PageContext } from "./context";

/** Locale from `?lang=`, German by default. Club colour from theme.ts. */
export function pageContext(c: Context<AppEnv>): PageContext {
  const lang = c.req.query("lang");
  const locale: Locale = isLocale(lang) ? lang : "de";
  const primary = primaryOf(c.env, (name) => c.req.query(name));
  const asked = parseHex(c.req.query("primary"));
  return {
    locale,
    t: messagesFor(locale).ui,
    f: (template, values) => format(locale, template, values),
    primary,
    preview: asked ? `primary=${asked}` : "",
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
   * The route template, e.g. "/t/:slug". The speed metrics (`public/js/vitals.js`) report per
   * template, never the real path: paths hold slugs and helper tokens.
   */
  route?: string;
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
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <meta name="referrer" content="no-referrer" />
        <title>{props.title}</title>
        <meta name="turnierwand-build" content={BUILD} />
        {props.route ? <meta name="turnierwand-route" content={props.route} /> : null}
        <link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
        <link
          rel="icon"
          href={ctx.primary ? `/icon.svg?p=${ctx.primary}` : "/favicon.svg"}
          type="image/svg+xml"
        />
        <link rel="stylesheet" href={assetPath("/css/app.css")} />
        {/* The club colour. Its address names the colour, so it is cached for a year already. */}
        {ctx.primary ? <link rel="stylesheet" href={`/theme.css?p=${ctx.primary}`} /> : null}
        {(props.styles ?? []).map((href) => (
          <link rel="stylesheet" href={assetPath(href)} />
        ))}
        <script
          type="application/json"
          id="turnierwand-ui"
          dangerouslySetInnerHTML={{
            __html: scriptJson(`{"locale":"${ctx.locale}","ui":${uiCatalogJson(ctx.locale)}}`),
          }}
        />
        {Object.entries(props.data ?? {}).map(([id, json]) => (
          <script
            type="application/json"
            id={id}
            dangerouslySetInnerHTML={{ __html: scriptJson(json) }}
          />
        ))}
        {props.script ? <script type="module" src={assetPath(`/js/${props.script}`)} /> : null}
        {(props.script ? (MODULE_GRAPH[props.script] ?? []) : []).map((file) => (
          <link rel="modulepreload" href={assetPath(`/js/${file}`)} />
        ))}
      </head>
      <body class={props.bodyClass}>
        <a class="skip" href="#main">
          {ctx.t.common.skipToContent}
        </a>
        {props.children}
        {props.langSwitch && props.path ? (
          <footer class="page-footer">
            <span class="footer-brand">
              <Lockup size={20} />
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
  options: {
    status?: 200 | 400 | 403 | 404 | 502;
    frameAncestors?: "'none'" | "*";
    cache?: string;
  } = {},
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
      <main id="main" class="page narrow auth">
        <div class="auth-panel">
          <a class="brand" href={ctx.locale === "de" ? "/" : "/?lang=en"}>
            <Lockup />
          </a>
          <h1>{ctx.t.common.notFoundTitle}</h1>
          <p>{ctx.t.common.notFoundText}</p>
          <p>
            <a href={ctx.locale === "de" ? "/" : "/?lang=en"}>{ctx.t.common.backHome}</a>
          </p>
        </div>
        <HomeBoard ctx={ctx} sample />
      </main>
    </Document>,
    { status: 404 },
  );
}

/**
 * The page of a helper link that does not work: revoked, replaced or never made. One page and one
 * status for all three, so that an address says nothing about which links exist.
 */
export function helperLinkEnded(
  c: Context<AppEnv>,
  ctx: PageContext,
): Response | Promise<Response> {
  const home = ctx.locale === "de" ? "/" : "/?lang=en";
  return renderPage(
    c,
    <Document ctx={ctx} title={ctx.t.helper.endedTitle}>
      <main id="main" class="page narrow auth">
        <div class="auth-panel">
          <a class="brand" href={home}>
            <Lockup />
          </a>
          <h1>{ctx.t.helper.endedTitle}</h1>
          <p>{ctx.t.errors.linkRevoked}</p>
        </div>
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

import type { Context } from "hono";
import type { AppEnv } from "./http";

/**
 * Versioned asset URLs. Pages name their CSS and JavaScript as `/v/<build>/css/app.css`, where
 * `<build>` is the commit that `scripts/deploy.sh` sets as `__BUILD_COMMIT__`. A deploy changes
 * every asset URL, so the browser may keep an asset for a year (`immutable`) and never asks
 * again. The pages themselves are never cached (`renderPage`).
 *
 * The files stay at their plain paths in `public/` (`/js/core.js`); the Worker serves the
 * versioned path from the `ASSETS` binding. ES module imports are relative (`./core.js`), so a
 * module under `/v/<build>/js/` loads its imports from the same version.
 *
 * A deployment without a commit (a self-hoster's own `wrangler deploy`, `wrangler dev`) uses the
 * version "dev" and answers with `no-cache`: nothing goes stale, the browser only revalidates.
 */
declare const __BUILD_COMMIT__: string | undefined;

const commit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__.trim() : "";

/** The asset version of this deployment: the commit, or "dev". */
export const BUILD = /^[0-9a-z]{4,40}$/.test(commit) ? commit : "dev";

/** `/css/app.css` gives `/v/<build>/css/app.css`. */
export const assetPath = (path: string): string => `/v/${BUILD}${path}`;

/**
 * Page modules and the modules they import, directly or through other modules. The page lists
 * them as `modulepreload`, so the browser fetches the whole module graph at once instead of one
 * level after the other. `test/app-speed.test.ts` checks this table against the `import`
 * statements in `public/js/`.
 */
export const MODULE_GRAPH: Readonly<Record<string, readonly string[]>> = {
  "admin-list.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "nav.js",
    "nav-core.js",
    "page.js",
    "palette.js",
    "palette-core.js",
  ],
  "admin.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "live.js",
    "live-pool.js",
    "page.js",
    "views.js",
    "qr.js",
    "nav.js",
    "nav-core.js",
    "palette.js",
    "palette-core.js",
  ],
  "auth.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "nav.js",
    "nav-core.js",
    "page.js",
    "policy.js",
  ],
  "embed.js": ["core.js", "net.js", "vitals.js", "vitals-core.js", "live.js", "views.js", "qr.js"],
  "helper.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "live.js",
    "policy.js",
    "optimistic.js",
  ],
  "print.js": ["core.js", "net.js", "vitals.js", "vitals-core.js", "views.js", "qr.js"],
  "public.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "live.js",
    "live-pool.js",
    "page.js",
    "views.js",
    "qr.js",
    "nav.js",
    "nav-core.js",
  ],
  "site.js": [
    "core.js",
    "net.js",
    "vitals.js",
    "vitals-core.js",
    "nav.js",
    "nav-core.js",
    "page.js",
  ],
  "tv.js": ["core.js", "net.js", "vitals.js", "vitals-core.js", "live.js", "views.js", "qr.js"],
};

/** `immutable` for a year: the URL changes with every deploy. */
const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * `GET /v/<build>/<path>`: the file `<path>` of `public/`. The current build is cached for a
 * year. Another version (a page from before a deploy) still gets the current file, but only with
 * `no-cache`, so no browser keeps it under the old URL.
 */
export async function serveVersionedAsset(c: Context<AppEnv>): Promise<Response> {
  const url = new URL(c.req.url);
  const match = /^\/v\/([0-9a-z]{1,40})(\/.+)$/.exec(url.pathname);
  if (!match) return c.notFound();
  const [, version, path] = match as unknown as [string, string, string];
  // Only CSS, JavaScript and images: the asset folder holds nothing else that a page loads.
  if (!/^\/(?:css|js)\/[a-z0-9-]+\.(?:css|js)$|^\/[a-z0-9-]+\.svg$/.test(path)) {
    return c.notFound();
  }
  // The ETag check of the asset layer stays: a "dev" or older asset is revalidated, not resent.
  const conditional = c.req.header("if-none-match");
  const file = await c.env.ASSETS.fetch(
    new Request(new URL(path, url.origin), {
      headers: conditional ? { "if-none-match": conditional } : {},
    }),
  );
  if (file.status !== 200 && file.status !== 304) return c.notFound();
  const headers = new Headers(file.headers);
  headers.set("Cache-Control", version === BUILD && BUILD !== "dev" ? IMMUTABLE : "no-cache");
  // A module may be imported from another page of this site only.
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(file.status === 304 ? null : file.body, { status: file.status, headers });
}

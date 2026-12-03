import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { format, messagesFor } from "../../src/i18n";
import type { PageContext } from "../../src/pages/context";
import { planUrl } from "../../src/pages/plan-url";
import { TvPage } from "../../src/pages/tv";
import type { PublicSnapshot } from "../../src/room/snapshot";

const PUBLIC_DIR = join(import.meta.dirname, "../../public");
const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const SLUG = "example-cup";

const context: PageContext = {
  locale: "de",
  t: messagesFor("de").ui,
  f: (template, values) => format("de", template, values),
  primary: null,
  preview: "",
};

/**
 * The file in `public/` that a request path names, or null for a path that leaves the folder. The
 * page links its files under /v/<build>/ (assetPath); the files themselves sit in public/.
 */
export function publicFile(pathname: string): string | null {
  const file = normalize(join(PUBLIC_DIR, pathname.replace(/^\/v\/[^/]+/, "")));
  // With a trailing separator, a sibling folder such as public2 is outside.
  return file.startsWith(PUBLIC_DIR + sep) ? file : null;
}

/** The TV page of `snapshot` with the real style sheets and scripts, on a local port. */
export async function startTvSite(
  snapshot: PublicSnapshot,
): Promise<{ origin: string; stop: () => Promise<void> }> {
  const body = JSON.stringify(snapshot);
  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === `/t/${SLUG}/tv`) {
      const page = (
        <TvPage
          ctx={context}
          row={{
            id: "t1",
            name: snapshot.tournament.name,
            date: snapshot.tournament.date,
            venue: snapshot.tournament.venue,
          }}
          snapshotBody={body}
          full={url.searchParams.get("ansicht") === "voll"}
          hidden={snapshot.tournament.hideRanking}
          planUrl={planUrl({ origin: `http://${request.headers.host}`, slug: SLUG, locale: "de" })}
        />
      );
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html>${await page.toString()}`);
      return;
    }
    if (url.pathname === `/api/v1/tournaments/${SLUG}`) {
      response.setHeader("content-type", "application/json");
      response.end(body);
      return;
    }
    const file = publicFile(url.pathname);
    if (file === null) {
      response.statusCode = 403;
      response.end();
      return;
    }
    try {
      response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
      response.end(await readFile(file));
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export const TV_PATH = `/t/${SLUG}/tv`;

import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { posix } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectShared } from "../public/js/live-pool.js";
import { moduleUrl, navEnabled, navTarget, PrefetchCache } from "../public/js/nav-core.js";
import { rollsBack, snapshotGate } from "../public/js/optimistic.js";
import { leave, pageLife, whileAlive } from "../public/js/page.js";
import { filterItems, isTyping, matchScore, shortcuts } from "../public/js/palette-core.js";
import {
  beaconBody,
  clsOf,
  inpOf,
  PUBLIC_SAMPLE_RATE,
  sampleRate,
  targetName,
} from "../public/js/vitals-core.js";
import {
  assetVersion,
  configFormatProblem,
  configProblems,
  parseJsonc,
} from "../scripts/deploy-checks.mjs";
import { BUILD, MODULE_GRAPH, serveVersionedAsset } from "../src/assets";
import type { AppEnv } from "../src/http";
import { vitals } from "../src/routes/vitals";
import {
  bucketOf,
  DAILY_ROW_CAP,
  dayOf,
  parseBeacon,
  POOL_ROW_CAP,
  percentileOf,
  rateLimiter,
  readPercentiles,
  readTargets,
  storeSamples,
} from "../src/vitals";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

/** The browser modules as text, read by Vite at test time. */
const modules = import.meta.glob<string>("../public/js/**/*.js", {
  query: "?raw",
  import: "default",
  eager: true,
});

/**
 * The relative imports of a module as paths below `public/js`: `import ... from "./x.js"`,
 * `import "../x.js"` and `export ... from "./detail/x.js"`. `folder` is the module's own folder.
 */
function importsOf(source: string, folder = ""): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(
    /(?:^|\n)\s*(?:import|export)\b[^;]*?["'](\.{1,2}\/[a-z/-]+\.js)["']/g,
  )) {
    found.add(posix.normalize(posix.join(folder, match[1] as string)));
  }
  return [...found];
}

/** The local name under which a module imports `api` from core.js, or null. */
function coreApiName(source: string): string | null {
  const names = /import\s*\{([^}]*)\}\s*from\s*"\.\/core\.js"/.exec(source)?.[1] ?? "";
  for (const part of names.split(",")) {
    const [name, alias] = part.trim().split(/\s+as\s+/);
    if (name === "api") return alias ?? name;
  }
  return null;
}

function closure(file: string): string[] {
  const seen = new Set<string>();
  const visit = (name: string) => {
    for (const dep of importsOf(modules[`../public/js/${name}`] ?? "", posix.dirname(name))) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      visit(dep);
    }
  };
  visit(file);
  return [...seen].sort();
}

describe("versioned assets", () => {
  it("names CSS and modules under the build version and preloads the whole module graph", async () => {
    expect(BUILD).toBe("a1b2c3d4e5f6");
    const login = await (await call("/login")).text();
    expect(login).toContain('href="/v/a1b2c3d4e5f6/css/app.css"');
    expect(login).toContain('src="/v/a1b2c3d4e5f6/js/auth.js"');
    for (const file of MODULE_GRAPH["auth.js"] ?? []) {
      expect(login).toContain(`<link rel="modulepreload" href="/v/a1b2c3d4e5f6/js/${file}"/>`);
    }
    expect(login).toContain('<meta name="turnierwand-route" content="/login"/>');
    expect(login).toContain('<meta name="turnierwand-build" content="a1b2c3d4e5f6"/>');
  });

  it("lists every module that each page module imports, directly or not", () => {
    // The extraction must find imports; an empty graph would pass anything.
    expect(importsOf(modules["../public/js/admin.js"] ?? "")).toContain("core.js");
    const pages = Object.keys(MODULE_GRAPH).sort();
    expect(pages).toContain("helper.js");
    for (const page of pages) {
      expect({ page, modules: [...(MODULE_GRAPH[page] ?? [])].sort() }).toEqual({
        page,
        modules: closure(page),
      });
    }
  });

  it("loads the page change and the palette on every page that shows the organiser bar", () => {
    for (const page of ["account.js", "admin-list.js", "admin.js"]) {
      expect({
        page,
        modules: closure(page).filter((m) => ["nav.js", "palette.js"].includes(m)),
      }).toEqual({
        page,
        modules: expect.arrayContaining(["nav.js", "palette.js"]),
      });
    }
  });

  it("links palette.css on every page that loads palette.js, so a page change keeps it", () => {
    const source = Object.entries(
      import.meta.glob<string>("../src/routes/pages.tsx", {
        query: "?raw",
        import: "default",
        eager: true,
      }),
    )[0]?.[1];
    const documents = (source ?? "").split("<Document").slice(1);
    const seen: string[] = [];
    for (const chunk of documents) {
      const opening = chunk.slice(0, chunk.indexOf("\n    >"));
      const script = /script="([^"]+)"/.exec(opening)?.[1];
      if (!script || !closure(script).includes("palette.js")) continue;
      seen.push(script);
      expect({ script, styles: opening }).toEqual({
        script,
        styles: expect.stringContaining("/css/palette.css"),
      });
    }
    // Control: the extraction finds the organiser pages; an empty list would pass anything.
    expect(seen).toEqual(
      expect.arrayContaining(["account.js", "account.js", "admin-list.js", "admin.js"]),
    );
  });

  it("serves every module that a page preloads or imports, also those in subfolders", async () => {
    const served: string[] = [];
    for (const page of Object.keys(MODULE_GRAPH)) {
      for (const file of new Set([page, ...(MODULE_GRAPH[page] ?? []), ...closure(page)])) {
        const res = await call(`/v/a1b2c3d4e5f6/js/${file}`);
        expect({ page, file, status: res.status }).toEqual({ page, file, status: 200 });
        expect(res.headers.get("content-type") ?? "").toContain("javascript");
        expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        await res.arrayBuffer();
        served.push(file);
      }
    }
    // A graph without the subfolder modules would pass the loop above.
    expect(served).toContain("detail/row-input.js");
    expect(served).toContain("detail/overview.js");
  });

  it("serves subfolders of the module folder only, with plain lowercase names", async () => {
    // Without the asset binding, a path that passes the name rule answers 307 to the plain file
    // and any other path answers 404, so the rule shows without a file behind the path.
    const app = new Hono<AppEnv>();
    app.get("/v/*", serveVersionedAsset);
    const answer = async (path: string) =>
      app.request(`https://turnierwand.example/v/a1b2c3d4e5f6${path}`, {}, {
        ...env,
        ASSETS: undefined,
      } as unknown as Env);
    const nested = await answer("/js/detail/row-input.js");
    expect(nested.status).toBe(307);
    expect(nested.headers.get("location")).toBe("/js/detail/row-input.js");
    expect((await answer("/js/a/b/c.js")).status).toBe(307);
    for (const path of [
      "/js/detail/..%2Fcore.js",
      "/js/detail/%2E%2E%2Fsrc%2Findex.tsx",
      "/js/detail//row-input.js",
      "/js/Detail/row-input.js",
      "/js/detail/Row_Input.js",
      "/js/detail/.row-input.js",
      "/js/detail/",
      "/js/detail/row-input.d.ts",
      "/js/core.js.map",
      "/x/js/core.js",
      "/css/detail/detail.css",
      "/fonts/x/y.woff2",
    ]) {
      expect({ path, status: (await answer(path)).status }).toEqual({ path, status: 404 });
    }
  });

  it("serves the current build for a year and another version without caching", async () => {
    const current = await call("/v/a1b2c3d4e5f6/js/core.js");
    expect(current.status).toBe(200);
    expect(current.headers.get("content-type")).toContain("javascript");
    expect(current.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await current.text()).toContain("export function fmt");

    const css = await call("/v/a1b2c3d4e5f6/css/app.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    // The brand fonts load relative to app.css, so under the same version, also cached for a year.
    const fonts = [...(await css.text()).matchAll(/url\("([^"]+\.woff2)"\)/g)].map((m) => m[1]);
    expect(fonts.length).toBeGreaterThan(3);
    for (const font of fonts) {
      expect(font).toMatch(/^\.\.\/fonts\//);
      const res = await call(
        new URL(font as string, "https://x.invalid/v/a1b2c3d4e5f6/css/").pathname,
      );
      expect({ font, status: res.status }).toEqual({ font, status: 200 });
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    }

    const old = await call("/v/0123abcd/js/core.js");
    expect(old.status).toBe(200);
    expect(old.headers.get("cache-control")).toBe("no-cache");

    for (const path of [
      "/v/a1b2c3d4e5f6/js/missing.js",
      "/v/a1b2c3d4e5f6/js/live.d.ts",
      "/v/a1b2c3d4e5f6/../wrangler.jsonc",
      "/v/a1b2c3d4e5f6/js/../../src/index.tsx",
    ]) {
      const res = await call(path);
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
      expect(res.headers.get("cache-control") ?? "").not.toContain("immutable");
    }
  });
});

describe("one request per view", () => {
  it("answers an organiser command with the admin snapshot when the page asks for it", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "one-request");
    const res = await call("/api/v1/admin/tournaments/one-request/commands?include=adminSnapshot", {
      cookie,
      body: { type: "setVisibility", visibility: "public", expectedVersion: version },
    });
    expect(res.status).toBe(200);
    const body = await json<{ version: number; adminSnapshot: Record<string, unknown> }>(res);
    expect(body.adminSnapshot).toMatchObject({ version: body.version, visibility: "public" });
    expect(body.adminSnapshot.state).toEqual(expect.any(Object));
    expect(body.adminSnapshot.issues).toEqual(expect.any(Array));

    // A conflict carries it as well, so the page needs no reload.
    const stale = await call(
      "/api/v1/admin/tournaments/one-request/commands?include=adminSnapshot",
      {
        cookie,
        body: { type: "setVisibility", visibility: "draft", expectedVersion: version },
      },
    );
    expect(stale.status).toBe(409);
    expect((await json<{ adminSnapshot: { version: number } }>(stale)).adminSnapshot.version).toBe(
      body.version,
    );

    // Without the parameter the answer stays as documented.
    const plain = await command(cookie, "one-request", {
      type: "setVisibility",
      visibility: "public",
      expectedVersion: body.version,
    });
    expect(await json(plain)).not.toHaveProperty("adminSnapshot");
  });

  it("never gives a helper the admin snapshot", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "one-request-helper");
    const res = await call(`/api/v1/helper/${token}/commands?include=adminSnapshot`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).not.toHaveProperty("adminSnapshot");
  });

  it("sends no first snapshot to a socket that already has the current version", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "since-cup");
    const open = async (path: string) => {
      const res = await call(path, { headers: { upgrade: "websocket" } });
      expect(res.status).toBe(101);
      const ws = res.webSocket as WebSocket;
      const messages: { version: number }[] = [];
      ws.addEventListener("message", (e) => {
        if (e.data !== "pong") messages.push(JSON.parse(String(e.data)) as { version: number });
      });
      ws.accept();
      return { ws, messages };
    };
    const current = await open(`/api/v1/helper/${token}/ws?since=${version}`);
    const behind = await open(`/api/v1/helper/${token}/ws?since=${version - 1}`);
    const plain = await open(`/api/v1/helper/${token}/ws`);
    await vi.waitUntil(() => behind.messages.length === 1 && plain.messages.length === 1);
    // A round trip on the current socket: the room answers its ping after any first message.
    current.ws.send("ping");
    await new Promise((r) => setTimeout(r, 100));
    expect(current.messages).toEqual([]);

    await call(`/api/v1/helper/${token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    await vi.waitUntil(() => current.messages.length === 1);
    expect(current.messages[0]?.version).toBe(version + 1);
    for (const s of [current, behind, plain]) s.ws.close(1000, "done");
  });
});

describe("speed beacon", () => {
  const beacon = (body: string, headers: Record<string, string> = {}, cookie?: string) =>
    call("/api/v1/vitals", {
      body,
      ...(cookie ? { cookie } : {}),
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        "sec-fetch-site": "same-origin",
        ...headers,
      },
    });

  it("stores counts per route template, metric and bucket, and the attribution", async () => {
    const res = await beacon(
      JSON.stringify({
        m: [
          { r: "/h/:token", n: "INP", v: 580.4, t: "click button.plus" },
          { r: "/h/:token", n: "LCP", v: 3100, t: "li > p.big-score" },
          { r: "/h/:token", n: "CLS", v: 0.04 },
          { r: "/admin/t/:slug", n: "RDR", v: 640, t: "section#main[slot=step]" },
          // Unknown route and metric, a negative value: left out.
          { r: "/h/abcdefghijklmnopqrstuv", n: "INP", v: 100 },
          { r: "/h/:token", n: "FID", v: 100 },
          { r: "/h/:token", n: "INP", v: -1 },
          // Text that is no element name: the value counts, the text does not.
          { r: "/t/:slug", n: "INP", v: 900, t: "Max Mustermann <script>" },
          { r: "/t/:slug", n: "INP", v: 900, t: "call 0664 1234567 for help" },
        ],
      }),
    );
    expect(res.status).toBe(204);
    const day = dayOf(Date.now());
    const rows = await readPercentiles(env.DB, day);
    const find = (route: string, metric: string) =>
      rows.find((r) => r.route === route && r.metric === metric);
    expect(find("/h/:token", "INP")).toMatchObject({ n: 1, p75: 600 });
    expect(find("/h/:token", "LCP")).toMatchObject({ n: 1, p75: 4000 });
    expect(find("/h/:token", "CLS")).toMatchObject({ n: 1, p75: 50 });
    expect(find("/admin/t/:slug", "RDR")).toMatchObject({ n: 1, p75: 800 });
    expect(find("/t/:slug", "INP")).toMatchObject({ n: 2 });
    expect(rows.some((r) => r.route.includes("abcdefghij") || (r.metric as string) === "FID")).toBe(
      false,
    );
    const targets = await readTargets(env.DB, day);
    // Attribution only for values over budget (the RDR of 640 ms is within 1 s).
    expect(targets.map((x) => x.target).sort()).toEqual(["click button.plus", "li > p.big-score"]);
    // No row holds a path, a token or text from the page.
    const all = await env.DB.prepare(
      "SELECT route, target FROM speed_targets UNION ALL SELECT route, metric FROM speed_buckets",
    ).all();
    expect(JSON.stringify(all.results)).not.toMatch(/Mustermann|abcdefghij|0664/);
    // The day counters count upserts: 2 counters, 6 values, 2 element names.
    const counters = await env.DB.prepare(
      "SELECT pool, n FROM speed_quota WHERE day = ? ORDER BY pool",
    )
      .bind(day)
      .all();
    expect(counters.results).toEqual([
      { pool: "*", n: 10 },
      { pool: "public", n: 10 },
    ]);
  });

  it("takes a beacon only from this site and only as JSON or text", async () => {
    const body = JSON.stringify({ m: [{ r: "/", n: "LCP", v: 300 }] });
    expect((await beacon(body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(
      (await beacon(body, { "content-type": "application/x-www-form-urlencoded" })).status,
    ).toBe(415);
    expect((await beacon("not json")).status).toBe(400);
    expect(
      (await beacon(JSON.stringify({ m: Array(13).fill({ r: "/", n: "LCP", v: 1 }) }))).status,
    ).toBe(400);
    expect((await beacon("x".repeat(5000))).status).toBe(413);
    // Text bodies stay limited to this one route.
    const other = await call("/api/v1/auth/logout", {
      body: "{}",
      headers: { "content-type": "text/plain", "sec-fetch-site": "same-origin" },
    });
    expect(other.status).toBe(415);
  });

  it("stops at the daily cap of written rows, not values", async () => {
    const now = Date.UTC(2031, 0, 5, 12);
    const day = dayOf(now);
    await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, '*', ?)")
      .bind(day, DAILY_ROW_CAP - 3)
      .run();
    // One value over budget with a name: 2 counters, value and name are 4 rows, one too many.
    const over = await storeSamples(
      env.DB,
      [{ route: "/", metric: "LCP", value: 9000, target: "main > h1" }],
      now,
    );
    expect(over).toBe(false);
    expect(await readPercentiles(env.DB, day)).toEqual([]);
    // Without a name it is 3 rows: it fits, and then the day is full.
    const fits = await storeSamples(
      env.DB,
      [{ route: "/", metric: "LCP", value: 100, target: "main > h1" }],
      now,
    );
    expect(fits).toBe(true);
    expect(await readPercentiles(env.DB, day)).toMatchObject([{ route: "/", n: 1 }]);
  });

  /** The count of a day counter in `speed_quota`, undefined without a row. */
  const used = async (day: string, pool: string) =>
    (
      await env.DB.prepare("SELECT n FROM speed_quota WHERE day = ? AND pool = ?")
        .bind(day, pool)
        .first<{ n: number }>()
    )?.n;
  const oneValue = [{ route: "/admin" as const, metric: "LCP" as const, value: 100, target: null }];

  it("keeps a share of the day for each organisation when others use up theirs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2031, 3, 7, 12));
    const day = dayOf(Date.now());
    const organiser = await signInAs("organiser");
    const pool = `org:${organiser.orgId}`;
    try {
      // Senders without an account used up their share.
      await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, 'public', ?)")
        .bind(day, POOL_ROW_CAP)
        .run();
      const body = JSON.stringify({ m: [{ r: "/admin/t/:slug", n: "RDR", v: 300 }] });
      expect((await beacon(body)).status).toBe(204);
      expect(await used(day, "public")).toBe(POOL_ROW_CAP);
      // The organiser's beacon still counts: 2 counters and 1 value.
      expect((await beacon(body, {}, organiser.cookie)).status).toBe(204);
      expect(await used(day, pool)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
    // One organisation stops at its own share too, and the deployment cap holds for every pool.
    const later = Date.UTC(2031, 2, 3, 12);
    await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, ?, ?)")
      .bind(dayOf(later), pool, POOL_ROW_CAP - 2)
      .run();
    expect(await storeSamples(env.DB, oneValue, later, pool)).toBe(false);
    expect(await storeSamples(env.DB, oneValue, later, "org:other")).toBe(true);
    await env.DB.prepare("UPDATE speed_quota SET n = ? WHERE day = ? AND pool = '*'")
      .bind(DAILY_ROW_CAP, dayOf(later))
      .run();
    expect(await storeSamples(env.DB, oneValue, later, "org:third")).toBe(false);
  });

  it("fills a pool exactly to its cap and refuses the beacon after it", async () => {
    const now = Date.UTC(2031, 7, 1, 12);
    const day = dayOf(now);
    await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, 'org:edge', ?)")
      .bind(day, POOL_ROW_CAP - 3)
      .run();
    expect(await storeSamples(env.DB, oneValue, now, "org:edge")).toBe(true);
    expect(await used(day, "org:edge")).toBe(POOL_ROW_CAP);
    expect(await storeSamples(env.DB, oneValue, now, "org:edge")).toBe(false);
    expect(await used(day, "org:edge")).toBe(POOL_ROW_CAP);
    // Only the stored beacon counts for the deployment.
    expect(await used(day, "*")).toBe(3);
  });

  it("gives the pool its rows back when the deployment cap refuses", async () => {
    const now = Date.UTC(2031, 7, 2, 12);
    const day = dayOf(now);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, 'org:refund', 100)").bind(
        day,
      ),
      env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, '*', ?)").bind(
        day,
        DAILY_ROW_CAP - 2,
      ),
    ]);
    expect(await storeSamples(env.DB, oneValue, now, "org:refund")).toBe(false);
    expect(await used(day, "org:refund")).toBe(100);
    expect(await used(day, "*")).toBe(DAILY_ROW_CAP - 2);
    expect(await readPercentiles(env.DB, day)).toEqual([]);
  });

  it("never passes a cap with beacons that arrive at the same moment", async () => {
    const now = Date.UTC(2031, 7, 3, 12);
    const day = dayOf(now);
    await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, 'org:race', ?)")
      .bind(day, POOL_ROW_CAP - 30)
      .run();
    const answers = await Promise.all(
      Array.from({ length: 20 }, () => storeSamples(env.DB, oneValue, now, "org:race")),
    );
    expect(answers.filter(Boolean)).toHaveLength(10);
    expect(await used(day, "org:race")).toBe(POOL_ROW_CAP);
    expect(await readPercentiles(env.DB, day)).toMatchObject([{ route: "/admin", n: 10 }]);
  });

  it("starts a new day at midnight UTC with empty counters", async () => {
    const last = Date.UTC(2031, 6, 9, 23, 59, 59, 999);
    const first = last + 1;
    await env.DB.prepare("INSERT INTO speed_quota (day, pool, n) VALUES (?, 'public', ?)")
      .bind(dayOf(last), POOL_ROW_CAP)
      .run();
    expect(await storeSamples(env.DB, oneValue, last)).toBe(false);
    expect(await storeSamples(env.DB, oneValue, first)).toBe(true);
    expect([dayOf(last), dayOf(first)]).toEqual(["2031-07-09", "2031-07-10"]);
    expect(await used(dayOf(first), "public")).toBe(3);
    expect(await used(dayOf(last), "public")).toBe(POOL_ROW_CAP);
  });

  it("counts a beacon without a session in the public pool without the session secret", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2031, 8, 1, 12));
    const day = dayOf(Date.now());
    const organiser = await signInAs("organiser");
    let secretRead = false;
    const noSecret = { ...env } as Record<string, unknown>;
    Object.defineProperty(noSecret, "SESSION_SECRET", {
      get() {
        secretRead = true;
        return undefined;
      },
    });
    const send = (cookie?: string) =>
      vitals.request(
        "https://turnierwand.example/vitals",
        {
          method: "POST",
          body: JSON.stringify({ m: [{ r: "/t/:slug", n: "LCP", v: 300 }] }),
          headers: { "content-type": "text/plain", ...(cookie ? { cookie } : {}) },
        },
        noSecret as unknown as Env,
      );
    try {
      expect((await send()).status).toBe(204);
      expect(secretRead).toBe(false);
      expect(await used(day, "public")).toBe(3);
      // A cookie that cannot be checked (no secret here) counts as public, still 204.
      expect((await send(organiser.cookie)).status).toBe(204);
      expect(secretRead).toBe(true);
      expect(await used(day, "public")).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes old rows with the first beacon of a day, and never on a GET", async () => {
    const now = Date.UTC(2031, 5, 1, 12);
    const old = dayOf(now - 100 * 86_400_000);
    const insertOld = () =>
      env.DB.batch([
        env.DB.prepare(
          "INSERT OR IGNORE INTO speed_buckets (day, route, metric, bucket, n) VALUES (?, '/', 'LCP', 3, 1)",
        ).bind(old),
        env.DB.prepare(
          "INSERT OR IGNORE INTO speed_targets (day, route, metric, target, n, worst) VALUES (?, '/', 'LCP', 'main h1', 1, 9000)",
        ).bind(old),
      ]);
    const count = async () =>
      (
        await env.DB.prepare(
          "SELECT (SELECT COUNT(*) FROM speed_buckets WHERE day = ?1) + (SELECT COUNT(*) FROM speed_targets WHERE day = ?1) AS n",
        )
          .bind(old)
          .first<{ n: number }>()
      )?.n;
    await insertOld();
    // The admin page only reads.
    const admin = await signInAs("admin");
    expect((await call("/admin/speed", { cookie: admin.cookie })).status).toBe(200);
    expect(await count()).toBe(2);
    await storeSamples(env.DB, [{ route: "/", metric: "LCP", value: 100, target: null }], now);
    expect(await count()).toBe(0);
  });

  it("limits beacons per isolate", () => {
    const allow = rateLimiter(3, 1000);
    expect([allow(0), allow(1), allow(2), allow(3)]).toEqual([true, true, true, false]);
    expect(allow(1000)).toBe(true);
  });

  it("reports a percentile as the upper edge of its bucket", () => {
    expect(bucketOf(0)).toBe(0);
    expect(bucketOf(200)).toBe(bucketOf(150) + 1);
    expect(bucketOf(10 ** 9)).toBe(bucketOf(60000));
    const counts = Array(23).fill(0) as number[];
    counts[bucketOf(100)] = 7;
    counts[bucketOf(450)] = 2;
    counts[bucketOf(2400)] = 1;
    expect(percentileOf(counts, 0.75)).toBe(500);
    expect(percentileOf(counts, 0.5)).toBe(100);
    expect(percentileOf(counts, 0.9)).toBe(500);
    expect(percentileOf(counts, 1)).toBe(2500);
    expect(parseBeacon(JSON.stringify({ m: [{ r: "/", n: "CLS", v: 0.123 }] }))).toEqual([
      { route: "/", metric: "CLS", value: 123, target: null },
    ]);
  });
});

describe("speed page", () => {
  it("shows p75 and p90 against the budgets to admins only", async () => {
    await storeSamples(
      env.DB,
      [
        { route: "/t/:slug", metric: "INP", value: 120, target: "click a.small" },
        { route: "/t/:slug", metric: "INP", value: 900, target: "click button.plus" },
      ],
      Date.now(),
    );
    const admin = await signInAs("admin");
    const res = await call("/admin/speed", { cookie: admin.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-route="/t/:slug" data-metric="INP"');
    expect(html).toContain("über dem Budget");
    expect(html).toContain("click button.plus");
    // Within budget: counted, but no element name kept.
    expect(html).not.toContain("click a.small");
    const list = await (await call("/admin", { cookie: admin.cookie })).text();
    expect(list).toContain('href="/admin/speed"');

    const organiser = await signInAs("organiser", admin.orgId);
    expect((await call("/admin/speed", { cookie: organiser.cookie })).status).toBe(404);
    expect(await (await call("/admin", { cookie: organiser.cookie })).text()).not.toContain(
      "/admin/speed",
    );
  });
});

describe("speed metrics in the browser (vitals-core.js)", () => {
  const el = (tagName: string, attrs: Record<string, string> = {}, parentElement?: unknown) => ({
    tagName,
    id: attrs.id ?? "",
    className: attrs.class ?? "",
    getAttribute: (name: string) => attrs[name] ?? null,
    parentElement,
  });

  it("names an element by tag, id, slot and class, never by its text", () => {
    expect(targetName(el("BUTTON", { class: "big plus" }))).toBe("button.big");
    expect(targetName(el("SECTION", { id: "main", "data-slot": "step" }))).toBe(
      "section#main[slot=step]",
    );
    expect(targetName(el("A", {}, el("LI", {}, el("UL", { class: "steps" }))))).toBe("li > a");
    expect(targetName(el("DIV", { class: "x<script>" }))).toBe("div.xscript");
    expect(targetName(null)).toBe("");
  });

  it("takes the longest interaction, one less per 50", () => {
    expect(inpOf([])).toBeNull();
    const entries = [
      { interactionId: 1, duration: 40, name: "pointerdown", target: "button.plus" },
      { interactionId: 1, duration: 120, name: "click", target: "button.plus" },
      { interactionId: 2, duration: 80, name: "keydown", target: "input" },
    ];
    expect(inpOf(entries)).toEqual({ value: 120, target: "click button.plus" });
    const many = Array.from({ length: 60 }, (_, i) => ({ interactionId: i + 1, duration: i }));
    expect(inpOf(many)?.value).toBe(58);
  });

  it("sums layout shifts per session window and leaves out shifts after input", () => {
    const value = clsOf([
      { value: 0.05, startTime: 100, target: "div.a" },
      { value: 0.1, startTime: 600, target: "div.b" },
      { value: 0.5, startTime: 700, hadRecentInput: true },
      { value: 0.02, startTime: 3000 },
    ]).value;
    expect(value).toBeCloseTo(0.15);
    expect(clsOf([{ value: 0.1, startTime: 0, target: "div.b" }]).target).toBe("div.b");
  });

  it("builds a beacon the server accepts", () => {
    const body = beaconBody([
      { route: "/t/:slug", metric: "LCP", value: 812.6, target: "main > h1" },
      { route: "/t/:slug", metric: "CLS", value: 0.0123 },
    ]);
    expect(JSON.parse(body)).toEqual({
      m: [
        { r: "/t/:slug", n: "LCP", v: 813, t: "main > h1" },
        { r: "/t/:slug", n: "CLS", v: 0.012 },
      ],
    });
    expect(parseBeacon(body)).toEqual([
      { route: "/t/:slug", metric: "LCP", value: 813, target: "main > h1" },
      { route: "/t/:slug", metric: "CLS", value: 12, target: null },
    ]);
  });
});

describe("page changes without reload (nav-core.js)", () => {
  const at = new URL("https://turnierwand.example/admin");

  it("loads links of this site itself, except pages that must load normally", () => {
    expect(navTarget("/admin/t/cup?step=results", at)?.pathname).toBe("/admin/t/cup");
    expect(navTarget("/t/cup", at)).not.toBeNull();
    expect(navTarget("/t/cup/print", at)).not.toBeNull();
    for (const href of [
      "https://other.example/admin",
      "mailto:x@example.org",
      "/h/abcdefghijklmnopqrstuv",
      "/t/cup/tv",
      "/t/cup/embed?view=table",
      "/auth/oidc/start",
      "/auth/oidc/start?invite=abc",
      "/auth/oidc/start?link=1",
      "/api/v1/admin/tournaments",
      "/v/abc123/js/core.js",
      "/favicon.svg",
      "/admin?lang=en",
      "#main",
    ]) {
      expect({ href, target: navTarget(href, at) }).toEqual({ href, target: null });
    }
    // Control: an organiser page next to the sign-in routes is still loaded without reload.
    expect(navTarget("/admin", at)?.pathname).toBe("/admin");
    const english = new URL("https://turnierwand.example/admin?lang=en");
    expect(navTarget("/admin/t/cup?lang=en", english)).not.toBeNull();
    expect(navTarget("/admin/t/cup", english)).toBeNull();
  });

  it("keeps a prefetched page for a short time and a few pages at most", () => {
    const cache = new PrefetchCache<string>(1000, 2);
    cache.set("a", "A", 0);
    expect(cache.get("a", 999)).toBe("A");
    expect(cache.get("a", 1001)).toBeUndefined();
    cache.set("a", "A", 2000);
    cache.set("b", "B", 2000);
    cache.set("c", "C", 2000);
    expect([cache.get("a", 2001), cache.get("b", 2001), cache.get("c", 2001)]).toEqual([
      undefined,
      "B",
      "C",
    ]);
  });

  it("runs a page module again under a new address", () => {
    const src = "https://turnierwand.example/v/b1/js/admin.js";
    expect(moduleUrl(src, 0)).toBe(src);
    expect(moduleUrl(src, 1)).toBe(`${src}?visit=2`);
    expect(moduleUrl(src, 2)).toBe(`${src}?visit=3`);
  });
});

describe("live sockets across page changes (live-pool.js)", () => {
  afterEach(() => vi.useRealTimers());

  function fakeConnect() {
    const made: { options: any; closed: boolean }[] = [];
    const connect = (options: any) => {
      const record = { options, closed: false };
      made.push(record);
      return {
        refresh: async () => {},
        accept: () => {},
        version: options.version,
        connected: true,
        close: () => {
          record.closed = true;
        },
      };
    };
    return { made, connect: connect as any };
  }

  it("hands a parked socket to the next page on the same path, with the newest snapshot", () => {
    vi.useFakeTimers();
    const { made, connect } = fakeConnect();
    const first: object[] = [];
    connectShared(
      { wsPath: "/ws/a", pollPath: "/a", version: 1, onSnapshot: (s) => first.push(s) },
      { connect },
    );
    made[0]?.options.onSnapshot({ version: 2 });
    expect(first).toEqual([{ version: 2 }]);
    leave();
    made[0]?.options.onSnapshot({ version: 3 });
    expect(first).toHaveLength(1);

    const second: object[] = [];
    connectShared(
      { wsPath: "/ws/a", pollPath: "/a", version: 2, onSnapshot: (s) => second.push(s) },
      { connect },
    );
    expect(made).toHaveLength(1);
    expect(second).toEqual([{ version: 3 }]);
    vi.advanceTimersByTime(60_000);
    expect(made[0]?.closed).toBe(false);
  });

  it("closes a parked socket that no page takes over, and never hands over a final one", () => {
    vi.useFakeTimers();
    const { made, connect } = fakeConnect();
    connectShared(
      { wsPath: "/ws/b", pollPath: "/b", version: 1, onSnapshot: () => {} },
      { connect },
    );
    leave();
    vi.advanceTimersByTime(25_000);
    expect(made[0]?.closed).toBe(true);

    connectShared(
      { wsPath: "/ws/c", pollPath: "/c", version: 1, onSnapshot: () => {} },
      { connect },
    );
    made[1]?.options.onStatus("notPublic", 1);
    leave();
    connectShared(
      { wsPath: "/ws/c", pollPath: "/c", version: 1, onSnapshot: () => {} },
      { connect },
    );
    expect(made).toHaveLength(3);
    expect(made[1]?.closed).toBe(true);
  });
});

describe("optimistic result entry (optimistic.js)", () => {
  it("holds a live snapshot while a command is on its way, then shows the newest", () => {
    const gate = snapshotGate();
    expect(gate.offer({ version: 4 })).toEqual({ version: 4 });
    gate.begin();
    // The live snapshot already holds the queued goal: showing it now would count it twice.
    expect(gate.offer({ version: 5 })).toBeNull();
    expect(gate.offer({ version: 6 })).toBeNull();
    expect(gate.end({ version: 5 })).toEqual({ version: 6 });
    expect(gate.offer({ version: 7 })).toEqual({ version: 7 });
    gate.begin();
    expect(gate.end()).toBeNull();
  });

  it("names the entries that roll back the score", () => {
    expect(rollsBack({ type: "goal" })).toBe(true);
    expect(rollsBack({ type: "setPenalties" })).toBe(true);
    expect(rollsBack({ type: "startMatch" })).toBe(false);
  });
});

describe("command palette (palette-core.js)", () => {
  it("finds tournaments by name, slug or venue, best match first", () => {
    const items = [
      { label: "Hallenturnier U11", keywords: "hallen-u11 Sporthalle Example" },
      { label: "Winter Cup", keywords: "winter-cup" },
      { label: "Alle Turniere" },
    ];
    expect(filterItems(items, "").map((x) => x.label)).toEqual(items.map((x) => x.label));
    expect(filterItems(items, "wint").map((x) => x.label)).toEqual(["Winter Cup"]);
    expect(filterItems(items, "turn")[0]?.label).toBe("Alle Turniere");
    expect(filterItems(items, "sporthalle").map((x) => x.label)).toEqual(["Hallenturnier U11"]);
    expect(filterItems(items, "zzz")).toEqual([]);
    expect(matchScore("janner", "Jänner")).toBeGreaterThan(0);
  });

  it("knows one-key and two-key shortcuts", () => {
    const keys = shortcuts({ "g t": "tournaments", "g a": "audit", "?": "help" }, 1000);
    expect(keys.press("?", 0)).toBe("help");
    expect(keys.press("g", 10)).toBeNull();
    expect(keys.press("t", 20)).toBe("tournaments");
    expect(keys.press("g", 30)).toBeNull();
    expect(keys.press("a", 2000)).toBeNull();
    expect(keys.press("t", 2010)).toBeNull();
  });

  it("stays off while a person types", () => {
    expect(isTyping({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTyping({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTyping({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: "BUTTON" })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe("deploy safety", () => {
  it("sends the versioned path to the plain file when the config has no asset binding", async () => {
    const app = new Hono<AppEnv>();
    app.get("/v/*", serveVersionedAsset);
    const res = await app.request("https://turnierwand.example/v/a1b2c3d4e5f6/js/core.js", {}, {
      ...env,
      ASSETS: undefined,
    } as unknown as Env);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/js/core.js");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  const config = Object.values(
    import.meta.glob<string>("../wrangler.jsonc", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  )[0] as string;

  it("accepts the repository config and refuses one without the asset binding", () => {
    expect(configProblems(parseJsonc(config))).toEqual([]);
    const old = config.replace(', "binding": "ASSETS"', "");
    // The control probe: the replacement must have changed the text.
    expect(old).not.toBe(config);
    expect(configProblems(parseJsonc(old))).toEqual([
      'top level: "assets" needs "binding": "ASSETS".',
    ]);
    expect(configProblems({})).toEqual(['top level: "assets" is missing.']);
    const scoped = { assets: { binding: "ASSETS" }, env: { club: { assets: { directory: "x" } } } };
    expect(configProblems(scoped, "club")).toHaveLength(1);
    expect(configProblems(scoped, "other")).toEqual([]);
    // An environment without its own "assets" inherits the top-level one, as wrangler does.
    expect(configProblems({ assets: { binding: "ASSETS" }, env: { club: {} } }, "club")).toEqual(
      [],
    );
    expect(
      configProblems({ assets: { binding: "ASSETS" }, env: { club: { assets: null } } }, "club"),
    ).toEqual([]);
    // The messages never carry a value of the file.
    expect(JSON.stringify(configProblems({ assets: { binding: "SECRET_VALUE" } }))).not.toContain(
      "SECRET_VALUE",
    );
  });

  it("refuses a TOML config with a message that names the formats it reads", () => {
    expect(configFormatProblem("instances/wrangler.toml")).toEqual(
      expect.stringMatching(
        /^instances\/wrangler\.toml: TOML is not supported here; .*wrangler\.jsonc or wrangler\.json/,
      ),
    );
    expect(configFormatProblem("wrangler.jsonc")).toBeNull();
    expect(configFormatProblem("wrangler.local.json")).toBeNull();
  });

  it("reads JSONC with comments, trailing commas and slashes in strings", () => {
    expect(
      parseJsonc(`{
        // a comment
        "url": "https://example.org/a//b", /* block */
        "list": [1, 2,],
        "quote": "say \\"hi\\" // not a comment",
      }`),
    ).toEqual({
      url: "https://example.org/a//b",
      list: [1, 2],
      quote: 'say "hi" // not a comment',
    });
  });

  it("derives the asset version from the content, so changed files get a new URL", async () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const files = [
      { path: "js/core.js", bytes: bytes("export const a = 1;") },
      { path: "css/app.css", bytes: bytes("a{b:1}") },
    ];
    const version = await assetVersion(files);
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(await assetVersion([...files].reverse())).toBe(version);
    expect(
      // Same length, other bytes.
      await assetVersion([files[0]!, { path: "css/app.css", bytes: bytes("a{b:2}") }]),
    ).not.toBe(version);
    expect(
      await assetVersion([files[0]!, { path: "css/other.css", bytes: bytes("a{b:1}") }]),
    ).not.toBe(version);
  });
});

describe("page changes and stale pages", () => {
  it("marks a page module as gone when nav.js leaves the page", () => {
    const life = pageLife();
    expect(life.alive).toBe(true);
    leave();
    expect(life.alive).toBe(false);
  });

  it("sends nothing for a page that is gone and drops answers that arrive after it", async () => {
    const life = pageLife();
    const sent: string[] = [];
    const answers: Array<(ok: boolean) => void> = [];
    const request = whileAlive(life, (path: string) => {
      sent.push(path);
      return new Promise<string>((resolve, reject) =>
        answers.push((ok) => (ok ? resolve(path) : reject(new Error(path)))),
      );
    });
    const outcome = (p: Promise<string>) =>
      Promise.race([
        p.then(
          (value) => `answer ${value}`,
          (error: Error) => `error ${error.message}`,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 20)),
      ]);
    const live = request("/a");
    answers[0]?.(true);
    expect(await outcome(live)).toBe("answer /a");
    const failing = request("/b");
    answers[1]?.(false);
    expect(await outcome(failing)).toBe("error /b");
    // The organiser leaves while two requests are on their way.
    const late = request("/c");
    const lateError = request("/d");
    leave();
    answers[2]?.(true);
    answers[3]?.(false);
    expect([await outcome(late), await outcome(lateError)]).toEqual(["pending", "pending"]);
    void request("/e");
    expect(sent).toEqual(["/a", "/b", "/c", "/d"]);
  });

  it("binds every request of the organiser pages to the page life", () => {
    for (const file of ["account.js", "admin.js", "admin-list.js"]) {
      const source = modules[`../public/js/${file}`] ?? "";
      const raw = coreApiName(source);
      expect(raw, file).not.toBeNull();
      // core.js's api comes in under another name, is bound once, and is never called directly.
      expect(raw, file).not.toBe("api");
      expect(source, file).toContain(`const api = whileAlive(pageLife(), ${raw});`);
      expect(source.includes(`${raw}(`), file).toBe(false);
    }
  });

  it("turns page changes without reload off on a deployment without asset version", () => {
    expect(navEnabled("dev")).toBe(false);
    expect(navEnabled("")).toBe(false);
    expect(navEnabled("a1b2c3d4e5f6")).toBe(true);
  });

  it("drops every prefetched page after a write", () => {
    const cache = new PrefetchCache<string>(10_000, 8);
    cache.set("a", "A", 0);
    cache.set("b", "B", 0);
    cache.clear();
    expect([cache.get("a", 1), cache.get("b", 1)]).toEqual([undefined, undefined]);
  });

  it("samples the public views and keeps every organiser and helper view", () => {
    expect(PUBLIC_SAMPLE_RATE).toBe(0.1);
    for (const route of ["/", "/t/:slug", "/t/:slug/tv", "/t/:slug/print", "/t/:slug/embed"]) {
      expect({ route, rate: sampleRate(route) }).toEqual({ route, rate: 0.1 });
    }
    for (const route of ["/admin", "/admin/t/:slug", "/h/:token", "/login"]) {
      expect({ route, rate: sampleRate(route) }).toEqual({ route, rate: 1 });
    }
  });
});

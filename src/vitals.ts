/**
 * Speed metrics of the pages: Web Vitals with attribution and the time from a route change to its
 * data. The pages measure in the browser (`public/js/vitals.js`) and send one beacon per page view
 * to `POST /api/v1/vitals`. The Worker keeps only counts per day, route template, metric and value
 * bucket (`speed_buckets`) and per attribution target (`speed_targets`): no path, no person, no
 * IP. Admins read p75 and p90 against the budgets on `/admin/speed`.
 *
 * Cost on the Workers Free plan: D1 allows 100 000 written rows a day, shared with sessions,
 * sign-in and the tournament registry. The endpoint is open, so the cost has a hard ceiling:
 *
 * - A beacon runs one upsert per value, one per value over its budget (attribution), and two
 *   for the day counters (`speed_quota`): the deployment and the sender's pool. The counters
 *   count these upserts. At `DAILY_ROW_CAP` for the deployment, or `POOL_ROW_CAP` for the pool,
 *   the Worker stops writing for the day. A beacon reserves its rows on both counters before it
 *   writes anything, each reservation one conditional statement, so parallel beacons from many
 *   isolates never pass a cap.
 * - The pool of a signed-in user is the organisation; everyone else shares the pool "public".
 *   So a sender without an account fills at most the public share, and one organisation at
 *   most its own: the organisers of the other organisations keep their measurements. The
 *   sender cannot choose the pool; it comes from the session cookie.
 * - D1 also counts the update of each table's primary key index as a written row, so one upsert
 *   writes about two rows: at most about 10 000 written rows a day, a tenth of the Free plan.
 *   The first beacon of a day also deletes the rows older than `KEPT_DAYS` (a few hundred at
 *   most).
 * - Public views (plan, TV, print, embed, start page) send for one view in ten
 *   (`sampleRate` in public/js/vitals-core.js); organiser, helper and sign-in pages for every
 *   view. Sampling changes the counts on the admin page, not the percentiles.
 * - Each isolate takes at most `RATE_LIMIT` beacons per `RATE_WINDOW_MS`.
 */

/** Route templates a page may report. The pages set them in `<meta name="turnierwand-route">`. */
export const ROUTE_TEMPLATES = [
  "/",
  "/setup",
  "/login",
  "/invite/:token",
  "/admin",
  "/admin/speed",
  "/admin/account",
  "/admin/account/link/:id",
  "/admin/t/:slug",
  "/h/:token",
  "/t/:slug",
  "/t/:slug/tv",
  "/t/:slug/print",
  "/t/:slug/embed",
  "other",
] as const;
export type RouteTemplate = (typeof ROUTE_TEMPLATES)[number];

/**
 * Metrics: Largest Contentful Paint, Interaction to Next Paint, Cumulative Layout Shift (sent
 * as the shift score; stored times 1000) and RDR, "route change to data ready": from the click
 * on a link or step to the moment the page shows the data of the new route.
 */
export const METRICS = ["LCP", "INP", "CLS", "RDR"] as const;
export type Metric = (typeof METRICS)[number];

/** Budgets: the value that p75 (and p90 where named) must not exceed. CLS is times 1000. */
export const BUDGETS: Record<Metric, { p75: number; p90?: number }> = {
  LCP: { p75: 2500 },
  INP: { p75: 200, p90: 500 },
  CLS: { p75: 100 },
  RDR: { p75: 1000 },
};

/**
 * Upper bucket edges. A value counts in the first bucket whose edge is at least the value; a
 * percentile is reported as that edge ("p75 at most 200 ms"). Every budget is an edge, so a
 * budget check is exact.
 */
export const BUCKET_EDGES = [
  25, 50, 100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000,
  5000, 7500, 10000, 20000, 60000,
] as const;

/** Upserts a day for the deployment, the day counters included. See the cost note at the top. */
export const DAILY_ROW_CAP = 5_000;
/** Upserts a day for one pool: everyone without an account, or one organisation. */
export const POOL_ROW_CAP = 2_000;
/** The pool of senders without a session. */
export const PUBLIC_POOL = "public";
/** The pool of a sender: the organisation of a signed-in user, else `PUBLIC_POOL`. */
export const poolOf = (orgId: string | null | undefined): string =>
  orgId ? `org:${orgId}` : PUBLIC_POOL;
/** The counter of the whole deployment in `speed_quota`. */
const DEPLOYMENT = "*";
export const RATE_LIMIT = 60;
export const RATE_WINDOW_MS = 10_000;
/** Most values in one beacon. A page view has four metrics plus a few route changes. */
export const MAX_VALUES = 12;
/** Days the admin page shows. Rows older than `KEPT_DAYS` go with the first beacon of a day. */
export const SHOWN_DAYS = 7;
export const KEPT_DAYS = 90;

export interface Sample {
  route: RouteTemplate;
  metric: Metric;
  /** Milliseconds; CLS times 1000. Rounded. */
  value: number;
  target: string | null;
}

/** The bucket index of a value. */
export function bucketOf(value: number): number {
  const i = BUCKET_EDGES.findIndex((edge) => value <= edge);
  return i < 0 ? BUCKET_EDGES.length - 1 : i;
}

/** One element as `targetName` in public/js/vitals-core.js builds it: tag, id, class, slot. */
const ELEMENT =
  "[a-z][a-z0-9]{0,11}(?:#[A-Za-z0-9_-]{1,40})?(?:\\.[A-Za-z0-9_-]{1,40})?(?:\\[slot=[A-Za-z0-9_-]{1,40}\\])?";

/**
 * An attribution target in the shape the page builds: an optional event name, then an element,
 * optionally behind its parent: `click button.plus`, `li > a`, `section#main[slot=step]`. Any
 * other text (a sentence, a phone number with spaces) is left out, so the admin page shows
 * element names only.
 */
const EVENTS =
  "(?:click|dblclick|auxclick|contextmenu|pointerdown|pointerup|mousedown|mouseup|keydown|keyup|keypress|touchstart|touchend|input|beforeinput|change|submit|focusin|focusout)";
const TARGET = new RegExp(`^(?:${EVENTS} )?(?:${ELEMENT} > )?${ELEMENT}$`);

const isRoute = (value: unknown): value is RouteTemplate =>
  typeof value === "string" && (ROUTE_TEMPLATES as readonly string[]).includes(value);
const isMetric = (value: unknown): value is Metric =>
  typeof value === "string" && (METRICS as readonly string[]).includes(value);

/**
 * The samples of a beacon body: `{ "m": [{ "r": route, "n": metric, "v": value, "t": target? }] }`.
 * Invalid entries are left out; null when the body is not such an object or holds too many.
 */
export function parseBeacon(text: string): Sample[] | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || !Array.isArray((body as { m?: unknown }).m)) {
    return null;
  }
  const entries = (body as { m: unknown[] }).m;
  if (entries.length > MAX_VALUES) return null;
  const samples: Sample[] = [];
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const { r, n, v, t } = entry as Record<string, unknown>;
    if (!isRoute(r) || !isMetric(n) || typeof v !== "number" || !Number.isFinite(v)) continue;
    const scaled = n === "CLS" ? v * 1000 : v;
    if (scaled < 0 || scaled > 600_000) continue;
    const target = typeof t === "string" && TARGET.test(t) ? t : null;
    samples.push({ route: r, metric: n, value: Math.round(scaled), target });
  }
  return samples;
}

/** UTC day of a time, "2027-01-09". */
export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** A per-isolate token bucket. Nothing about the sender is kept. */
export function rateLimiter(limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS) {
  let tokens = limit;
  let at = 0;
  return (now: number): boolean => {
    tokens = Math.min(limit, tokens + ((now - at) / windowMs) * limit);
    at = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

/**
 * Adds `rows` to a day counter if the sum stays within `cap`, in one statement, so parallel
 * beacons cannot both pass the cap. Answers the new count, or null when the cap refuses.
 */
async function reserve(
  db: D1Database,
  day: string,
  pool: string,
  rows: number,
  cap: number,
): Promise<number | null> {
  if (rows > cap) return null;
  const row = await db
    .prepare(
      `INSERT INTO speed_quota (day, pool, n) VALUES (?1, ?2, ?3)
       ON CONFLICT (day, pool) DO UPDATE SET n = speed_quota.n + excluded.n
       WHERE speed_quota.n + excluded.n <= ?4
       RETURNING n`,
    )
    .bind(day, pool, rows, cap)
    .first<{ n: number }>();
  return row?.n ?? null;
}

/**
 * Stores the samples of one beacon from `pool` (`poolOf`). Answers false when the day's cap of
 * the pool or of the deployment is reached. It reserves the rows on the pool first, then on the
 * deployment, and gives the pool its rows back when the deployment refuses; only then it writes.
 */
export async function storeSamples(
  db: D1Database,
  samples: Sample[],
  now: number,
  pool: string = PUBLIC_POOL,
): Promise<boolean> {
  if (samples.length === 0) return true;
  const day = dayOf(now);
  // Attribution only where it helps: a value over its budget. It halves the writes.
  const attributed = samples.filter((s) => s.target !== null && s.value > BUDGETS[s.metric].p75);
  const rows = 2 + samples.length + attributed.length;
  if ((await reserve(db, day, pool, rows, POOL_ROW_CAP)) === null) return false;
  const total = await reserve(db, day, DEPLOYMENT, rows, DAILY_ROW_CAP);
  if (total === null) {
    await db
      .prepare("UPDATE speed_quota SET n = n - ? WHERE day = ? AND pool = ?")
      .bind(rows, day, pool)
      .run();
    return false;
  }
  const bucketUpsert = db.prepare(
    `INSERT INTO speed_buckets (day, route, metric, bucket, n) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (day, route, metric, bucket) DO UPDATE SET n = n + excluded.n`,
  );
  const targetUpsert = db.prepare(
    `INSERT INTO speed_targets (day, route, metric, target, n, worst) VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT (day, route, metric, target)
     DO UPDATE SET n = n + 1, worst = MAX(worst, excluded.worst)`,
  );
  const statements = [
    ...samples.map((s) => bucketUpsert.bind(day, s.route, s.metric, bucketOf(s.value), 1)),
    ...attributed.map((s) => targetUpsert.bind(day, s.route, s.metric, s.target, s.value)),
    // The first beacon of a day (the deployment counter holds only its rows) removes what is
    // older than `KEPT_DAYS`. A GET never writes.
    ...(total === rows ? pruneStatements(db, now) : []),
  ];
  await db.batch(statements);
  return true;
}

export interface Percentiles {
  route: string;
  metric: Metric;
  n: number;
  /** Upper bucket edge that holds the percentile; CLS times 1000. */
  p75: number;
  p90: number;
}

/** The value at percentile `p` (0..1) of bucket counts: the upper edge of its bucket. */
const LAST_EDGE = BUCKET_EDGES[BUCKET_EDGES.length - 1] as number;

export function percentileOf(counts: readonly number[], p: number): number {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  const rank = Math.ceil(total * p);
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i] ?? 0;
    if (seen >= rank) return BUCKET_EDGES[i] ?? LAST_EDGE;
  }
  return LAST_EDGE;
}

/** p75 and p90 per route template and metric since `fromDay`. */
export async function readPercentiles(db: D1Database, fromDay: string): Promise<Percentiles[]> {
  const rows = await db
    .prepare(
      `SELECT route, metric, bucket, SUM(n) AS n FROM speed_buckets
       WHERE day >= ? GROUP BY route, metric, bucket`,
    )
    .bind(fromDay)
    .all<{ route: string; metric: Metric; bucket: number; n: number }>();
  const grouped = new Map<string, { route: string; metric: Metric; counts: number[] }>();
  for (const row of rows.results) {
    if (!isMetric(row.metric)) continue;
    const key = `${row.route} ${row.metric}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = { route: row.route, metric: row.metric, counts: BUCKET_EDGES.map(() => 0) };
      grouped.set(key, entry);
    }
    if (row.bucket >= 0 && row.bucket < entry.counts.length) {
      entry.counts[row.bucket] = (entry.counts[row.bucket] ?? 0) + row.n;
    }
  }
  return [...grouped.values()]
    .map(({ route, metric, counts }) => ({
      route,
      metric,
      n: counts.reduce((a, b) => a + b, 0),
      p75: percentileOf(counts, 0.75),
      p90: percentileOf(counts, 0.9),
    }))
    .sort((a, b) =>
      a.route === b.route ? a.metric.localeCompare(b.metric) : a.route.localeCompare(b.route),
    );
}

export interface TargetRow {
  route: string;
  metric: Metric;
  target: string;
  n: number;
  worst: number;
}

/** The attribution targets with the worst values since `fromDay`. */
export async function readTargets(
  db: D1Database,
  fromDay: string,
  limit = 20,
): Promise<TargetRow[]> {
  const rows = await db
    .prepare(
      `SELECT route, metric, target, SUM(n) AS n, MAX(worst) AS worst FROM speed_targets
       WHERE day >= ? GROUP BY route, metric, target ORDER BY worst DESC LIMIT ?`,
    )
    .bind(fromDay, limit)
    .all<TargetRow>();
  return rows.results;
}

/** Deletes the rows older than `KEPT_DAYS`. */
function pruneStatements(db: D1Database, now: number): D1PreparedStatement[] {
  const oldest = dayOf(now - KEPT_DAYS * 86_400_000);
  return [
    db.prepare("DELETE FROM speed_buckets WHERE day < ?").bind(oldest),
    db.prepare("DELETE FROM speed_targets WHERE day < ?").bind(oldest),
    db.prepare("DELETE FROM speed_quota WHERE day < ?").bind(oldest),
  ];
}

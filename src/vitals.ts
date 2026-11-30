/**
 * Speed metrics of the pages: Web Vitals with attribution and the time from a route change to its
 * data. The pages measure in the browser (`public/js/vitals.js`) and send one beacon per page view
 * to `POST /api/v1/vitals`. The Worker keeps only counts per day, route template, metric and value
 * bucket (`speed_buckets`) and per attribution target (`speed_targets`): no path, no person, no
 * IP. Admins read p75 and p90 against the budgets on `/admin/speed`.
 *
 * Cost on the Workers Free plan: D1 allows 100 000 written rows a day. A beacon writes at most
 * one row per value plus the day counter, and the Worker stops counting at `DAILY_SAMPLE_CAP`
 * values a day. Each isolate also takes at most `RATE_LIMIT` beacons per `RATE_WINDOW_MS`.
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

export const DAILY_SAMPLE_CAP = 15_000;
export const RATE_LIMIT = 60;
export const RATE_WINDOW_MS = 10_000;
/** Most values in one beacon. A page view has four metrics plus a few route changes. */
export const MAX_VALUES = 12;
/** Days the admin page shows. Older rows are deleted when an admin opens the page. */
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

/**
 * An attribution target as the page builds it: `click button.plus`, `div#main[slot=step]`. Tag,
 * id, data-slot and one class only, so it never holds text that a person typed.
 */
const TARGET = /^[A-Za-z0-9 #.>_[\]=:-]{1,120}$/;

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

/** The counter row of a day: how many values were stored. */
const COUNTER = { route: "*", metric: "*", bucket: 0 } as const;

/**
 * Stores the samples of one beacon. Answers false when the day's cap is reached. The cap is read
 * before the write, so two beacons at the same moment may pass it by a few values.
 */
export async function storeSamples(
  db: D1Database,
  samples: Sample[],
  now: number,
): Promise<boolean> {
  if (samples.length === 0) return true;
  const day = dayOf(now);
  const counted = await db
    .prepare(
      "SELECT n FROM speed_buckets WHERE day = ? AND route = ? AND metric = ? AND bucket = ?",
    )
    .bind(day, COUNTER.route, COUNTER.metric, COUNTER.bucket)
    .first<{ n: number }>();
  if ((counted?.n ?? 0) >= DAILY_SAMPLE_CAP) return false;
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
    bucketUpsert.bind(day, COUNTER.route, COUNTER.metric, COUNTER.bucket, samples.length),
    ...samples.map((s) => bucketUpsert.bind(day, s.route, s.metric, bucketOf(s.value), 1)),
    ...samples
      .filter((s) => s.target !== null)
      .map((s) => targetUpsert.bind(day, s.route, s.metric, s.target, s.value)),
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
       WHERE day >= ? AND route != '*' GROUP BY route, metric, bucket`,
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

/** Deletes rows older than `KEPT_DAYS`. */
export async function pruneSamples(db: D1Database, now: number): Promise<void> {
  const oldest = dayOf(now - KEPT_DAYS * 86_400_000);
  await db.batch([
    db.prepare("DELETE FROM speed_buckets WHERE day < ?").bind(oldest),
    db.prepare("DELETE FROM speed_targets WHERE day < ?").bind(oldest),
  ]);
}

import { Hono } from "hono";
import { type AppEnv, jsonError } from "../http";
import { parseBeacon, rateLimiter, storeSamples } from "../vitals";

/**
 * `POST /api/v1/vitals`: the speed beacon of the pages (src/vitals.ts). The body is JSON, sent
 * as text/plain by `navigator.sendBeacon` or as JSON by `fetch`. It answers 204 also when the
 * day's cap is reached: the page has nothing to do about it.
 */
export const vitals = new Hono<AppEnv>();

/** Small on purpose: a beacon is a few hundred bytes. */
const MAX_BEACON_BYTES = 4096;

const allow = rateLimiter();

vitals.post("/vitals", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!allow(Date.now())) return jsonError(c, 429, "rateLimited", "too many speed beacons");
  const text = await c.req.text();
  if (text.length > MAX_BEACON_BYTES) {
    return jsonError(c, 413, "bodyTooLarge", "a speed beacon is at most 4 KB");
  }
  const samples = parseBeacon(text);
  if (samples === null) return jsonError(c, 400, "badRequest", "expected { m: [...] }");
  await storeSamples(c.env.DB, samples, Date.now());
  return c.body(null, 204);
});

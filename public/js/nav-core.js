// Decisions of the page navigation without reload (nav.js) that need no DOM, so tests can import
// them: which links nav.js may load itself, the prefetch cache and the address of a page module
// that runs a second time.

/** A prefetched page is used for this long; it carries a snapshot that the live socket updates. */
export const PREFETCH_TTL_MS = 15_000;
/** Most prefetched pages kept at once. */
export const PREFETCH_MAX = 8;

/**
 * Paths that always load as a normal page: the API, versioned assets, the sign-in routes (a GET
 * there starts a flow, so a prefetch must never send it), files, the helper page (a phone with
 * an offline queue), the TV view (a screen that runs for hours) and the embed.
 */
const FULL_LOAD = [
  /^\/api\//,
  /^\/v\//,
  /^\/auth\//,
  /^\/h\//,
  /^\/t\/[^/]+\/(?:tv|embed)\/?$/,
  /\.[a-z0-9]+$/i,
];

const english = (url) => url.searchParams.get("lang") === "en";

/**
 * The URL that nav.js may load without reload, or null for a normal page load: another origin
 * or protocol, a path in `FULL_LOAD`, another language (the page text is loaded once per page),
 * or a jump to an anchor of the same page.
 * @param {string} href
 * @param {URL} current
 * @returns {URL | null}
 */
export function navTarget(href, current) {
  let url;
  try {
    url = new URL(href, current);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.origin !== current.origin) return null;
  if (FULL_LOAD.some((pattern) => pattern.test(url.pathname))) return null;
  if (english(url) !== english(current)) return null;
  if (url.hash && url.pathname === current.pathname && url.search === current.search) return null;
  return url;
}

/**
 * True if pages of this deployment may load without reload. A deployment without an asset
 * version ("dev", src/assets.ts) cannot tell a page that a deploy changed the modules it holds
 * in memory, so every page loads normally there.
 * @param {string} build the content of `<meta name="turnierwand-build">`
 */
export const navEnabled = (build) => /^[0-9a-z]{4,40}$/.test(build) && build !== "dev";

/** The event that core.js sends before and after every write request (`api` with a body). */
export const WRITE_EVENT = "turnierwand:write";

/** The cache key of a page address: without the anchor. */
export const pageKey = (url) => {
  const copy = new URL(url);
  copy.hash = "";
  return copy.href;
};

/**
 * Prefetched pages by address, each for `ttl` ms, at most `max` (the oldest goes first).
 * @template T
 */
export class PrefetchCache {
  /** @param {number} [ttl] @param {number} [max] */
  constructor(ttl = PREFETCH_TTL_MS, max = PREFETCH_MAX) {
    this.ttl = ttl;
    this.max = max;
    /** @type {Map<string, { at: number, value: T }>} */
    this.entries = new Map();
  }

  /** @param {string} key @param {number} now @returns {T | undefined} */
  get(key, now) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now - entry.at > this.ttl) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /** @param {string} key @param {T} value @param {number} now */
  set(key, value, now) {
    this.entries.delete(key);
    this.entries.set(key, { at: now, value });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** @param {string} key */
  delete(key) {
    this.entries.delete(key);
  }

  /** Forgets every page: after a write, a prefetched page may show the state before it. */
  clear() {
    this.entries.clear();
  }
}

/**
 * The address under which a page module runs again. A module runs once per address; a page that
 * comes back (wizard, list, wizard) needs its module to run again on the new page, so the n-th
 * run gets `?visit=n`. Its imports (`./core.js`) keep their address and run once.
 * @param {string} src
 * @param {number} runs how often the module ran in this document
 * @returns {string}
 */
export function moduleUrl(src, runs) {
  if (runs <= 0) return src;
  const url = new URL(src);
  url.searchParams.set("visit", String(runs + 1));
  return url.href;
}

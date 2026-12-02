// Page changes without reload. A click on a link of this site (and a GET form) loads the next page
// with `fetch`, swaps the page in place and runs its module, so CSS, the shared modules and the
// organiser bar stay and nothing flashes. On hover, focus or pointer down the next page loads
// ahead (prefetch). Anything unusual falls back to a normal page load: an error, an answer that is
// not a page, another language or a newer deploy. Which links qualify: `navTarget` in
// nav-core.js. The helper page, the TV view and the embed always load normally.
//
// The old page module stops its listeners and live sockets first (`onLeave` in page.js); the
// live sockets are parked and taken over by the next page on the same tournament
// (live-pool.js). The contents of `<main>` are always new nodes, so no listener of the old page
// module stays on them; header and footer stay as they are.

import { leave } from "./page.js";
import {
  moduleUrl,
  navEnabled,
  navTarget,
  pageKey,
  PrefetchCache,
  WRITE_EVENT,
} from "./nav-core.js";
import { beginView, markDataReady, markRouteStart } from "./vitals.js";

/** @type {PrefetchCache<Promise<{ ok: boolean, url: string, text?: string }>>} */
const cache = new PrefetchCache();
/** How often each page module (address without `?visit`) ran in this document. */
const runs = new Map();
const initialModule = document.querySelector('script[type="module"][src]');
if (initialModule)
  runs.set(new URL(initialModule.getAttribute("src") ?? "", location.href).href, 1);
/** Modules preloaded for a prefetched page, by address. */
const preloaded = new Set();
/** The path of the page on screen. A history step on the same path belongs to the page module. */
let renderedPath = location.pathname;
/** Increases with every navigation: an older one that finishes later does nothing. */
let current = 0;
/** Pages slower than this show the loading bar. */
const LOADING_DELAY_MS = 120;

const here = () => new URL(location.href);
const buildOf = (doc) =>
  doc.querySelector('meta[name="turnierwand-build"]')?.getAttribute("content") ?? "";
/** Off on a deployment without asset version: every link then loads normally (`navEnabled`). */
const enabled = navEnabled(buildOf(document));
/** The address nav.js loads itself, or null for a normal page load. */
const target = (href) => (enabled ? navTarget(href, here()) : null);

if (enabled && "scrollRestoration" in history) history.scrollRestoration = "manual";

// A write (a command, a new tournament, an invite) makes every prefetched page stale.
document.addEventListener(WRITE_EVENT, () => cache.clear());

/** @param {string} url */
async function fetchPage(url) {
  try {
    const res = await fetch(url, { credentials: "same-origin", headers: { accept: "text/html" } });
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || !type.includes("text/html"))
      return { ok: false, url: res.url || url };
    return { ok: true, url: res.url || url, text: await res.text() };
  } catch {
    return { ok: false, url };
  }
}

/** Adds `<link rel="modulepreload">` once per address. */
function preload(href) {
  if (preloaded.has(href) || document.querySelector(`link[rel="modulepreload"][href="${href}"]`)) {
    return;
  }
  preloaded.add(href);
  const link = document.createElement("link");
  link.rel = "modulepreload";
  link.href = href;
  document.head.append(link);
}

/**
 * Starts loading the page behind a link and its modules: the page module under the address it
 * will run at, and every module the page names as `modulepreload`.
 * @param {string} href
 */
export function prefetch(href) {
  const url = target(href);
  // The same path (wizard steps, filters) is the page module's business: nothing to load.
  if (!url || url.pathname === location.pathname) return;
  const key = pageKey(url);
  if (cache.get(key, Date.now())) return;
  const page = fetchPage(url.href);
  cache.set(key, page, Date.now());
  void page.then((p) => {
    if (!p.ok || !p.text) return;
    const doc = new DOMParser().parseFromString(p.text, "text/html");
    if (buildOf(doc) !== buildOf(document)) return;
    for (const link of doc.querySelectorAll('link[rel="modulepreload"][href]')) {
      preload(new URL(link.getAttribute("href") ?? "", location.href).href);
    }
    const script = doc.querySelector('script[type="module"][src]');
    if (script) {
      const src = new URL(script.getAttribute("src") ?? "", location.href).href;
      preload(moduleUrl(src, runs.get(src) ?? 0));
    }
  });
}

const sameAttributes = (a, b) =>
  a.attributes.length === b.attributes.length &&
  [...b.attributes].every((attr) => a.getAttribute(attr.name) === attr.value);

/** Gives `node` the attributes of `next`. */
function syncAttributes(node, next) {
  if (sameAttributes(node, next)) return;
  // A copy: removing an attribute changes the live list.
  for (const attr of Array.from(node.attributes)) {
    if (!next.hasAttribute(attr.name)) node.removeAttribute(attr.name);
  }
  for (const attr of next.attributes) {
    if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
  }
}

/** How an element is found again on the next page: id, data-slot, or tag and class. */
function keyOf(node) {
  if (node.id) return `#${node.id}`;
  const slot = node.getAttribute("data-slot");
  if (slot) return `slot:${slot}`;
  return `${node.tagName}.${node.getAttribute("class") ?? ""}`;
}

/**
 * Makes the children of `node` those of `next`. An element with the same key stays and is
 * updated (the organiser bar keeps its nodes); `<main>` gets new children every time.
 */
function morphChildren(node, next) {
  const old = new Map();
  for (const child of node.children) {
    const key = keyOf(child);
    if (!old.has(key)) old.set(key, child);
  }
  const result = [];
  // A copy: `replaceChildren` below moves these nodes out of `next`.
  for (const child of Array.from(next.childNodes)) {
    if (child.nodeType !== Node.ELEMENT_NODE) {
      if (child.nodeType === Node.TEXT_NODE) result.push(child);
      continue;
    }
    const key = keyOf(child);
    const match = old.get(key);
    if (match && match.tagName === child.tagName) {
      old.delete(key);
      morphElement(match, child);
      result.push(match);
    } else {
      result.push(child);
    }
  }
  node.replaceChildren(...result);
}

function morphElement(node, next) {
  syncAttributes(node, next);
  if (node.tagName === "MAIN") node.replaceChildren(...next.childNodes);
  else morphChildren(node, next);
}

/** Loads the style sheets of the next page before the swap, so it never shows unstyled. */
async function loadStyles(doc) {
  const have = new Set(
    [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute("href")),
  );
  const added = [];
  for (const link of doc.querySelectorAll('link[rel="stylesheet"]')) {
    const href = link.getAttribute("href");
    if (have.has(href)) continue;
    const node = document.createElement("link");
    node.rel = "stylesheet";
    node.href = href ?? "";
    added.push(
      new Promise((resolve) => {
        node.addEventListener("load", resolve, { once: true });
        node.addEventListener("error", resolve, { once: true });
        setTimeout(resolve, 3000);
      }),
    );
    document.head.append(node);
  }
  await Promise.all(added);
}

/** The head of the next page: title, named metas, data blocks, preloads, style sheets. */
function syncHead(doc) {
  document.title = doc.title;
  const wanted = new Set(
    [...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute("href")),
  );
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    if (!wanted.has(link.getAttribute("href"))) link.remove();
  }
  for (const meta of doc.head.querySelectorAll("meta[name]")) {
    const name = meta.getAttribute("name");
    const mine = document.head.querySelector(`meta[name="${name}"]`);
    if (mine) mine.setAttribute("content", meta.getAttribute("content") ?? "");
    else document.head.append(meta.cloneNode());
  }
  for (const mine of document.head.querySelectorAll('meta[name^="turnierwand-"]')) {
    if (!doc.head.querySelector(`meta[name="${mine.getAttribute("name")}"]`)) mine.remove();
  }
  for (const block of document.querySelectorAll('script[type="application/json"]')) block.remove();
  for (const block of doc.querySelectorAll('script[type="application/json"]')) {
    document.head.append(block);
  }
  for (const link of doc.querySelectorAll('link[rel="modulepreload"][href]')) {
    preload(new URL(link.getAttribute("href") ?? "", location.href).href);
  }
}

/** Runs the module of the new page; a module that ran before runs again under `?visit=n`. */
async function runModule(doc) {
  const script = doc.querySelector('script[type="module"][src]');
  if (!script) return;
  const src = new URL(script.getAttribute("src") ?? "", location.href).href;
  const count = runs.get(src) ?? 0;
  runs.set(src, count + 1);
  await import(moduleUrl(src, count));
}

function focusPage(url, scrollY) {
  if (url.hash) {
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
  } else {
    scrollTo(0, scrollY ?? 0);
  }
  // The new page's heading gets the focus, so a screen reader reads where the person is now.
  const target = document.querySelector("main h1") ?? document.querySelector("main");
  if (target instanceof HTMLElement) {
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
}

/**
 * Shows the page at `href` without reload, or loads it normally when that is not possible.
 * @param {string} href
 * @param {{ replace?: boolean, fromHistory?: boolean }} [options]
 */
export async function navigate(href, options = {}) {
  const url = target(href);
  if (!url) {
    location.assign(href);
    return;
  }
  const id = ++current;
  markRouteStart();
  const loading = setTimeout(
    () => document.documentElement.classList.add("nav-loading"),
    LOADING_DELAY_MS,
  );
  try {
    const key = pageKey(url);
    const cached = cache.get(key, Date.now());
    // A prefetched page is used once: the next visit loads a fresh snapshot.
    cache.delete(key);
    const page = await (cached ?? fetchPage(url.href));
    if (id !== current) return;
    if (!page.ok || !page.text) {
      location.assign(url.href);
      return;
    }
    const doc = new DOMParser().parseFromString(page.text, "text/html");
    const target = new URL(page.url);
    target.hash = url.hash;
    if (
      buildOf(doc) !== buildOf(document) ||
      doc.documentElement.lang !== document.documentElement.lang
    ) {
      location.assign(target.href);
      return;
    }
    if (!options.fromHistory) {
      history.replaceState({ ...history.state, navScroll: scrollY }, "");
    }
    await loadStyles(doc);
    if (id !== current) return;
    leave();
    syncHead(doc);
    syncAttributes(document.body, doc.body);
    morphChildren(document.body, doc.body);
    if (!options.fromHistory) {
      if (options.replace) history.replaceState({ nav: 1 }, "", target.href);
      else history.pushState({ nav: 1 }, "", target.href);
    }
    renderedPath = target.pathname;
    beginView();
    await runModule(doc);
    focusPage(target, options.fromHistory ? history.state?.navScroll : 0);
    requestAnimationFrame(() => setTimeout(markDataReady, 0));
  } catch {
    location.assign(url.href);
  } finally {
    clearTimeout(loading);
    if (id === current) document.documentElement.classList.remove("nav-loading");
  }
}

/** The link that a pointer or focus event is about: a link, or the one link of a table row. */
function linkOf(event) {
  const node = event.target;
  if (!(node instanceof Element)) return null;
  const link = node.closest("a[href]") ?? node.closest("table.data tr")?.querySelector("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
  if (link.dataset.nav === "off") return null;
  return link;
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const node = event.target;
  const link = node instanceof Element ? node.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || linkOf({ target: link }) !== link) return;
  if (!target(link.href)) return;
  event.preventDefault();
  void navigate(link.href);
});

// A GET form without its own handler (a page module's handler calls preventDefault first).
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
  if ((form.getAttribute("method") ?? "get").toLowerCase() !== "get") return;
  const url = new URL(form.getAttribute("action") || location.pathname, location.href);
  url.search = new URLSearchParams(
    /** @type {any} */ ([...new FormData(form)].filter(([, v]) => typeof v === "string")),
  ).toString();
  if (!target(url.href)) return;
  event.preventDefault();
  void navigate(url.href);
});

const saveData = () => Boolean(/** @type {any} */ (navigator).connection?.saveData);
let hover = 0;
document.addEventListener("pointerover", (event) => {
  const link = linkOf(event);
  if (!link || saveData()) return;
  clearTimeout(hover);
  hover = setTimeout(() => prefetch(link.href), 60);
});
document.addEventListener("pointerout", () => clearTimeout(hover));
document.addEventListener(
  "pointerdown",
  (event) => {
    const link = linkOf(event);
    if (link) prefetch(link.href);
  },
  { passive: true },
);
// Focus moves fast through a table with the Tab key: load only where it stays a moment.
let focusTimer = 0;
document.addEventListener("focusin", (event) => {
  const link = linkOf(event);
  if (!link || saveData()) return;
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => prefetch(link.href), 100);
});
document.addEventListener("focusout", () => clearTimeout(focusTimer));

addEventListener("popstate", () => {
  if (!enabled) return;
  // A step on the same path (wizard steps) belongs to the page module.
  if (location.pathname === renderedPath) return;
  // Stop the old page first, so its own history listener does not draw it again.
  leave();
  void navigate(location.href, { fromHistory: true });
});

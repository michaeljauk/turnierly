// Pure helpers of the deploy preflight (scripts/deploy-prep.mjs), without Node imports so the
// tests can import them: read a wrangler.jsonc, check the asset binding, and compute the asset
// version from the content of `public/`.

/**
 * JSONC to JSON: removes `//` and `/* *\/` comments outside strings and trailing commas.
 * @param {string} text
 * @returns {unknown}
 */
export function parseJsonc(text) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      i += 1;
    } else if (c === '"') {
      inString = true;
      out += c;
      i += 1;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  // Trailing commas: a comma before a closing bracket, with only white space between.
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/**
 * Why the preflight cannot read a config file, or null when it can. It reads JSON and JSONC
 * only; a TOML config gets a message that says so instead of a parse error.
 * @param {string} path
 * @returns {string | null}
 */
export function configFormatProblem(path) {
  if (!/\.toml$/i.test(path)) return null;
  return `${path}: TOML is not supported here; the preflight reads wrangler.jsonc or wrangler.json only. Convert the file to JSONC (same keys).`;
}

/** The binding name the Worker reads the asset files through (src/assets.ts). */
export const ASSETS_BINDING = "ASSETS";

/**
 * Problems of a wrangler config for this Worker, as sentences without values from the file.
 * Empty when the config is fine. `env` checks that environment's asset settings as well.
 * @param {unknown} config
 * @param {string} [env]
 * @returns {string[]}
 */
export function configProblems(config, env) {
  const problems = [];
  const check = (assets, where) => {
    if (!assets || typeof assets !== "object") {
      problems.push(`${where}: "assets" is missing.`);
    } else if (/** @type {{ binding?: unknown }} */ (assets).binding !== ASSETS_BINDING) {
      problems.push(`${where}: "assets" needs "binding": "${ASSETS_BINDING}".`);
    }
  };
  const root = /** @type {Record<string, any>} */ (config ?? {});
  check(root.assets, "top level");
  if (env) {
    const scoped = root.env?.[env];
    // wrangler inherits "assets" into an environment that has none, also a null one
    // (`env.assets ?? topLevel.assets` in its config normalizer); an environment with its own
    // "assets" replaces the top-level object whole.
    if (scoped?.assets != null) check(scoped.assets, `env "${env}"`);
  }
  return problems;
}

/**
 * The asset version: the first 12 hex digits of SHA-256 over the path and the bytes of every
 * served file, sorted by path. Changed content gives a new version, so an `immutable` URL never
 * gets other content; the same content gives the same version, so a redeploy keeps the cache.
 * @param {{ path: string, bytes: Uint8Array }[]} files
 * @returns {Promise<string>}
 */
export async function assetVersion(files) {
  const encoder = new TextEncoder();
  const parts = [];
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const head = encoder.encode(`${file.path}\0${file.bytes.length}\0`);
    parts.push(head, file.bytes);
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return [...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

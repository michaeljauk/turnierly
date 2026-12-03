// The steps of the organiser page for one tournament and their addresses. The page opens on the
// overview; each step is a page of its own with `?step=` in the address.

/** The steps that prepare the tournament, in the order an organiser does them. */
const SETUP_STEPS = /** @type {const} */ (["settings", "teams", "groups", "schedule", "finals"]);

/** The steps of the tournament day. */
export const DAY_STEPS = /** @type {const} */ ([
  "helpers",
  "results",
  "decisions",
  "publish",
  "audit",
]);

/** Every step, setup first. */
export const STEPS = /** @type {const} */ ([...SETUP_STEPS, ...DAY_STEPS]);

/**
 * The event on `document` that asks the organiser page to open a step; its detail is `{ step }`.
 * The command palette and the keyboard shortcuts send it, the page opens the step.
 */
export const OPEN_STEP_EVENT = "turnierwand:open-step";

/** The overview: the page the organiser opens first, not a step. */
export const HOME = "home";

/** @typedef {(typeof STEPS)[number]} Step */

/**
 * Other names of a step. The share page renames the helper links step to "share"; until that
 * change is in, both names open it.
 */
const ALIASES = /** @type {Record<string, Step>} */ ({ share: "helpers" });

/**
 * The page a request shows: a known step or alias, else the overview. The page only ever holds
 * the step this returns, so every label and renderer sees one name per step.
 *
 * @param {string | undefined | null} requested The `step` query parameter.
 * @returns {Step | typeof HOME}
 */
export function resolveStep(requested) {
  const name = requested && Object.hasOwn(ALIASES, requested) ? ALIASES[requested] : requested;
  return STEPS.find((step) => step === name) ?? HOME;
}

/**
 * The match an address opens the results on: the `match` parameter when it has the shape of a
 * match id. Anything else opens no match.
 *
 * @param {string} search
 * @returns {string | null}
 */
export function matchParam(search) {
  const value = new URLSearchParams(search).get("match");
  return value && /^[\w-]+$/.test(value) ? value : null;
}

/**
 * The address of a step: the same page with `step` set, other parameters (language, colour
 * preview) kept. The overview has no `step`. `match` opens the step on one match; without it
 * the address names no match.
 *
 * @param {{ pathname: string, search: string }} location
 * @param {string} step
 * @param {string} [match]
 * @returns {string}
 */
export function stepHref({ pathname, search }, step, match) {
  const params = new URLSearchParams(search);
  if (step === HOME) params.delete("step");
  else params.set("step", step);
  if (match) params.set("match", match);
  else params.delete("match");
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

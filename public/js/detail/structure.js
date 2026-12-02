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

/** The overview: the page the organiser opens first, not a step. */
export const HOME = "home";

/** @typedef {(typeof STEPS)[number]} Step */

/**
 * The page a request shows: a known step, else the overview.
 *
 * @param {string | undefined | null} requested The `step` query parameter.
 * @returns {Step | typeof HOME}
 */
export function resolveStep(requested) {
  return STEPS.find((step) => step === requested) ?? HOME;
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

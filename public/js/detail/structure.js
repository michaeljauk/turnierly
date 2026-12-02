// The steps of the organiser page for one tournament, and the layout prototypes ("directions")
// it can show for a design comparison. The server reads `?direction=` once with
// `parseDirection` and hands the result to the page; nothing else reads the parameter.

/** The steps that prepare the tournament, in the order an organiser does them. */
export const SETUP_STEPS = /** @type {const} */ ([
  "settings",
  "teams",
  "groups",
  "schedule",
  "finals",
]);

/** The steps of the tournament day. */
export const DAY_STEPS = /** @type {const} */ ([
  "helpers",
  "results",
  "decisions",
  "publish",
  "audit",
]);

/** Every step, in the order of the classic tab row. */
export const STEPS = /** @type {const} */ ([...SETUP_STEPS, ...DAY_STEPS]);

/** The overview of direction c: a page of its own, not a step of the tab row. */
export const HOME = "home";

/** @typedef {(typeof STEPS)[number]} Step */
/** @typedef {"current" | "a" | "b" | "c"} Direction */

const PROTOTYPES = /** @type {const} */ (["a", "b", "c"]);

/**
 * The direction a request asks for. Anything else, and no value, is the current layout.
 *
 * @param {string | undefined | null} value The `direction` query parameter.
 * @returns {Direction}
 */
export function parseDirection(value) {
  return PROTOTYPES.find((name) => name === value) ?? "current";
}

/**
 * The page a direction opens without a `step` parameter.
 *
 * @param {Direction} direction
 * @returns {Step | typeof HOME}
 */
export function defaultStep(direction) {
  return direction === "c" ? HOME : "settings";
}

/**
 * The step a request shows: the asked step when the direction knows it, else the default.
 *
 * @param {string | undefined | null} requested
 * @param {Direction} direction
 * @returns {Step | typeof HOME}
 */
export function resolveStep(requested, direction) {
  if (STEPS.some((step) => step === requested)) return /** @type {Step} */ (requested);
  if (direction === "c" && requested === HOME) return HOME;
  return defaultStep(direction);
}

/**
 * True for a step that prepares the tournament.
 *
 * @param {string} step
 * @returns {boolean}
 */
export const isSetupStep = (step) => SETUP_STEPS.some((s) => s === step);

/**
 * The address of a step: the same page with `step` set, other parameters (language, colour
 * preview, direction) kept.
 *
 * @param {{ pathname: string, search: string }} location
 * @param {string} step
 * @returns {string}
 */
export function stepHref({ pathname, search }, step) {
  const params = new URLSearchParams(search);
  if (step === HOME) params.delete("step");
  else params.set("step", step);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

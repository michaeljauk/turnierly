// The layout of the organiser page for one tournament: the current tab row, or one of the
// prototypes a, b and c that Michael compares. Each prototype lives in one module, so the ones
// not picked go away with their file and their line here.

import { t } from "../core.js";
import { areasDirection } from "./direction-a.js";
import { wizardDirection } from "./direction-b.js";
import { overviewDirection } from "./direction-c.js";
import {
  arrangeSettings,
  connectionLabels,
  criterionRow,
  stepLabel,
  statusBadge,
} from "./polish.js";

/**
 * What the page asks of its layout.
 *
 * @typedef {{
 *   getSnap: () => any,
 *   getStep: () => string,
 *   goTo: (step: string) => void,
 *   notice: (text: string, kind?: string) => void,
 * }} PageHooks
 * @typedef {{
 *   polished: boolean,
 *   renderers: Record<string, () => unknown>,
 *   afterRender: (step: string) => void,
 *   bindForm: (form: { step: string, form: any, save: () => Promise<boolean> }) => { changed: () => void },
 *   stepLabel: (step: string) => string,
 *   connectionLabels: Record<string, string>,
 *   statusBadge?: typeof statusBadge,
 *   criterionRow?: typeof criterionRow,
 *   arrangeSettings?: (parts: Record<string, any>) => unknown[],
 * }} Layout
 */

/** @type {Layout} */
const CURRENT = {
  polished: false,
  renderers: {},
  afterRender: () => {},
  bindForm: () => ({ changed: () => {} }),
  stepLabel: (step) => t.steps[step],
  connectionLabels: {},
};

/** The parts all prototypes share; a direction adds its structure on top. */
const polished = () => ({
  ...CURRENT,
  polished: true,
  stepLabel,
  connectionLabels: connectionLabels(),
  statusBadge,
  criterionRow,
  arrangeSettings: (parts) => arrangeSettings(parts),
});

const DIRECTIONS = { a: areasDirection, b: wizardDirection, c: overviewDirection };

/**
 * The layout of a direction. The page gets the direction from the server; an unknown value is
 * the current layout.
 *
 * @param {string | undefined} direction
 * @param {PageHooks} hooks
 * @returns {Layout}
 */
export function layoutFor(direction, hooks) {
  if (!direction || !Object.hasOwn(DIRECTIONS, direction)) return CURRENT;
  return DIRECTIONS[/** @type {keyof typeof DIRECTIONS} */ (direction)](polished(), hooks);
}

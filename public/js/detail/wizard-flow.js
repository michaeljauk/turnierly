// The rules of the setup assistant (direction b): where "Weiter" and "Zurück" lead, the progress
// line, saving before a step change, and saving a form a moment after the last change. Pure, so
// that a test can run them without a page.

import { SETUP_STEPS } from "./structure.js";

/** The step after the last setup step: the tournament day starts with the share step. */
const FIRST_DAY_STEP = "helpers";

/**
 * Where the assistant stands: number and total for "Schritt 2 von 5", and the neighbours.
 * Null for a step outside the setup.
 *
 * @param {string} step
 * @returns {{ number: number, total: number, previous: string | null, next: string, last: boolean } | null}
 */
export function wizardPosition(step) {
  const index = SETUP_STEPS.findIndex((s) => s === step);
  if (index < 0) return null;
  const last = index === SETUP_STEPS.length - 1;
  return {
    number: index + 1,
    total: SETUP_STEPS.length,
    previous: index > 0 ? (SETUP_STEPS[index - 1] ?? null) : null,
    next: last ? FIRST_DAY_STEP : (SETUP_STEPS[index + 1] ?? FIRST_DAY_STEP),
    last,
  };
}

/**
 * "Weiter": saves the open step and goes on only when the save worked. A refused save keeps the
 * organiser on the step with the room's message.
 *
 * @param {{ save: () => Promise<boolean>, go: () => void }} handlers
 * @returns {() => Promise<boolean>} True when the step changed.
 */
export function createAdvance({ save, go }) {
  return async () => {
    if (!(await save())) return false;
    go();
    return true;
  };
}

/**
 * Saves a form a moment after the last change, so typing a name sends one write, not one per
 * letter. `flush` saves at once (before "Weiter" or a step change); `pending` says whether a
 * change is not saved yet, for the warning before leaving the page.
 *
 * @param {{
 *   save: () => Promise<boolean>,
 *   delayMs: number,
 *   setTimer: (run: () => void, ms: number) => unknown,
 *   clearTimer: (timer: unknown) => void,
 *   onSaved?: () => void,
 * }} options
 */
export function createAutosave({ save, delayMs, setTimer, clearTimer, onSaved }) {
  /** @type {unknown} */
  let timer = null;
  let dirty = false;
  const run = async () => {
    timer = null;
    if (!dirty) return true;
    dirty = false;
    const ok = await save();
    if (ok) onSaved?.();
    else dirty = true;
    return ok;
  };
  return {
    /** A field changed: save after the delay, counted from the last change. */
    changed() {
      dirty = true;
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => void run(), delayMs);
    },
    /** Saves a pending change now. True when nothing is left unsaved. */
    async flush() {
      if (timer !== null) clearTimer(timer);
      return run();
    },
    pending: () => dirty,
  };
}

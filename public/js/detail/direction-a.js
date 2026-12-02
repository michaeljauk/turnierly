// Direction a, "Zwei Bereiche": the ten steps split into "Vorbereiten" (five numbered steps,
// a sequence) and "Turniertag" (five unnumbered steps). Only the steps of the open area show.
// "Turniertag" opens on the results, the job of the day.

import { fill, h, slot, t } from "../core.js";
import { stepLink } from "./polish.js";
import { DAY_STEPS, isSetupStep, SETUP_STEPS } from "./structure.js";

/** The step each area opens on. */
const AREA_ENTRY = { setup: "settings", day: "results" };

/**
 * @param {import("./directions.js").Layout} base
 * @param {import("./directions.js").PageHooks} hooks
 * @returns {import("./directions.js").Layout}
 */
export function areasDirection(base, hooks) {
  const nav = (step) => {
    const setup = isSetupStep(step);
    const area = (key, label, open) =>
      stepLink(hooks, {
        step: AREA_ENTRY[key],
        label,
        current: open,
        className: "area-link",
      });
    const steps = setup ? SETUP_STEPS : DAY_STEPS;
    return [
      h(
        "nav",
        { class: "areas", "aria-label": t.detail.areas },
        area("setup", t.detail.setup, setup),
        area("day", t.detail.day, !setup),
      ),
      h(
        "nav",
        {
          class: setup ? "steps area-steps" : "steps area-steps unnumbered",
          "aria-label": setup ? t.detail.setup : t.detail.day,
        },
        h(
          "ol",
          {},
          steps.map((s) =>
            h(
              "li",
              {},
              stepLink(hooks, { step: s, label: base.stepLabel(s), current: s === step }),
            ),
          ),
        ),
      ),
    ];
  };
  return {
    ...base,
    afterRender: (step) => fill(slot("detail-nav"), nav(step)),
  };
}

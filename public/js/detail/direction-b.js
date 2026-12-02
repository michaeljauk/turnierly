// Direction b, "Assistent" (audit F3): the setup is a guided sequence, "Schritt 2 von 5", with one
// primary "Weiter" that saves the open step and goes on. The settings save themselves a moment
// after each change, and the page warns before it closes with a change not yet saved. The
// tournament day is a short tab row of its own.

import { fill, fmt, h, slot, t } from "../core.js";
import { arrangeSettings, stepLink } from "./polish.js";
import { DAY_STEPS, SETUP_STEPS } from "./structure.js";
import { createAdvance, createAutosave, wizardPosition } from "./wizard-flow.js";

/** Wait after the last change before the settings save: one write per pause, not per letter. */
export const AUTOSAVE_DELAY_MS = 800;

/**
 * @param {import("./directions.js").Layout} base
 * @param {import("./directions.js").PageHooks} hooks
 * @returns {import("./directions.js").Layout}
 */
export function wizardDirection(base, hooks) {
  /** The form of the open step that saves itself, if any. */
  let saver = null;
  window.addEventListener("beforeunload", (event) => {
    if (saver?.autosave.pending()) event.preventDefault();
  });

  const saveOpenStep = () =>
    saver && saver.step === hooks.getStep() ? saver.autosave.flush() : Promise.resolve(true);

  const progress = (step, position) =>
    h(
      "div",
      { class: "wizard-head" },
      stepLink(hooks, { step: "results", label: t.detail.toDay, className: "wizard-skip" }),
      h("p", {
        class: "wizard-count",
        text: fmt(t.detail.stepOf, {
          number: position.number,
          total: position.total,
          name: base.stepLabel(step),
        }),
      }),
      h(
        "ol",
        { class: "wizard-bar", "aria-label": t.detail.setup },
        SETUP_STEPS.map((s, i) =>
          h(
            "li",
            { class: i < position.number - 1 ? "done" : undefined },
            stepLink(hooks, { step: s, label: base.stepLabel(s), current: s === step }),
          ),
        ),
      ),
    );

  const dayTabs = (step) =>
    h(
      "nav",
      { class: "steps area-steps unnumbered", "aria-label": t.detail.day },
      h(
        "ol",
        {},
        h("li", {}, stepLink(hooks, { step: "settings", label: t.detail.editSetup })),
        DAY_STEPS.map((s) =>
          h("li", {}, stepLink(hooks, { step: s, label: base.stepLabel(s), current: s === step })),
        ),
      ),
    );

  const footer = (position) => {
    const next = createAdvance({ save: saveOpenStep, go: () => hooks.goTo(position.next) });
    return h(
      "div",
      { class: "wizard-footer" },
      position.previous
        ? stepLink(hooks, {
            step: position.previous,
            label: t.detail.back,
            className: "button ghost",
          })
        : h("span"),
      h("p", { class: "hint autosave-state", "data-slot": "autosave", role: "status" }),
      h("button", {
        type: "button",
        class: "button",
        "data-action": "next",
        text: position.last ? t.detail.finishSetup : t.detail.next,
        onClick: next,
      }),
    );
  };

  return {
    ...base,
    arrangeSettings: (parts) => arrangeSettings(parts, { save: false }),
    bindForm: ({ step, form, save }) => {
      const autosave = createAutosave({
        save,
        delayMs: AUTOSAVE_DELAY_MS,
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (timer) => clearTimeout(/** @type {number} */ (timer)),
        onSaved: () => fill(slot("autosave"), t.detail.autosaved),
      });
      form.addEventListener("input", () => autosave.changed());
      form.addEventListener("change", () => autosave.changed());
      saver = { step, autosave };
      return { changed: () => autosave.changed() };
    },
    afterRender: (step) => {
      const position = wizardPosition(step);
      fill(slot("detail-nav"), position ? progress(step, position) : dayTabs(step));
      fill(slot("detail-footer"), position ? footer(position) : null);
      if (position && saver?.step === step) fill(slot("autosave"), t.detail.autosaveHint);
    },
  };
}

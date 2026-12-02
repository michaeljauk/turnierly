// One short message at the bottom of the page, with an optional action such as "Undo" (the Gmail
// undo pattern). A new toast replaces the one on screen.

import { h } from "./core.js";
import { actionClick } from "./toast-action.js";

/** How long a toast stays: long enough to read it and reach its action. */
const TOAST_MS = 10_000;

let region = null;
let timer = 0;

/** The live region the toasts go into. Made once, so screen readers announce each toast. */
function toastRegion() {
  if (region) return region;
  region = h("div", { class: "toast-region", role: "status", "aria-live": "polite" });
  document.body.append(region);
  return region;
}

/** Removes the toast on screen, if any. */
export function dismiss() {
  clearTimeout(timer);
  toastRegion().replaceChildren();
}

/**
 * Shows `text`. With `action`, a button runs `action.run` once and closes the toast.
 *
 * @param {{ text: string, action?: { label: string, run: () => void } }} toastSpec
 */
export function toast({ text, action }) {
  dismiss();
  const button = action
    ? h("button", {
        type: "button",
        class: "toast-action",
        text: action.label,
        onClick: actionClick({ action, dismiss }),
      })
    : null;
  toastRegion().append(h("div", { class: "toast" }, h("span", { text }), button));
  timer = setTimeout(dismiss, TOAST_MS);
}

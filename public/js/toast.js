// One short message at the bottom of the page, with an optional action such as "Undo" (the Gmail
// undo pattern). A new toast replaces the one on screen, and a page change closes it.

import { h } from "./core.js";
import { onLeave } from "./page.js";
import { actionClick, createToaster } from "./toast-action.js";

/** How long a toast stays: long enough to read it and reach its action. */
const TOAST_MS = 10_000;

let region = null;

/**
 * The live region the toasts go into. Made once, so screen readers announce each toast. A page
 * change that swaps `<body>` drops it, so it goes back into the page when it is detached.
 */
function toastRegion() {
  if (region?.isConnected) return region;
  region ??= h("div", { class: "toast-region", role: "status", "aria-live": "polite" });
  document.body.append(region);
  return region;
}

/**
 * Shows `text`. With `action`, a button runs `action.run` once and closes the toast.
 *
 * @type {((toast: { text: string, action?: { label: string, run: () => void } }) => void) & { dismiss: () => void }}
 */
export const toast = createToaster({
  show: ({ text, action }, dismiss) => {
    const button = action
      ? h("button", {
          type: "button",
          class: "toast-action",
          text: action.label,
          onClick: actionClick({ action, dismiss }),
        })
      : null;
    toastRegion().append(h("div", { class: "toast" }, h("span", { text }), button));
  },
  clear: () => toastRegion().replaceChildren(),
  startTimer: (fn) => setTimeout(fn, TOAST_MS),
  stopTimer: (timer) => clearTimeout(timer),
  onLeave,
});

/** Removes the toast on screen, if any. */
export const dismiss = toast.dismiss;

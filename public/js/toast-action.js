// The click on the action of a toast, without the page: the toast closes first, so a second click
// cannot run the action twice.

/**
 * @param {{ action: { run: () => void }, dismiss: () => void }} toast
 * @returns {() => void}
 */
export function actionClick({ action, dismiss }) {
  return () => {
    dismiss();
    action.run();
  };
}

/**
 * The life of the toast on screen, without the page. A toast belongs to the page that showed it:
 * its action acts on that page. When nav.js changes the page without a reload, the toast closes
 * with it, or its "Undo" would act on a tournament that is no longer open. The toast region sits
 * in `<body>`, outside the part nav.js swaps.
 *
 * @param {object} io
 * @param {(toast: any, dismiss: () => void) => void} io.show Puts the toast on screen.
 * @param {() => void} io.clear Takes the toast off the screen.
 * @param {(fn: () => void) => number} io.startTimer Calls `fn` when the toast has been read.
 * @param {(timer: number) => void} io.stopTimer
 * @param {(fn: () => void) => void} io.onLeave Runs `fn` when the page is left without a reload.
 * @returns {((toast: any) => void) & { dismiss: () => void }} Shows a toast; `dismiss` takes the
 *   toast on screen away, as when the page locks.
 */
export function createToaster({ show, clear, startTimer, stopTimer, onLeave }) {
  let timer = 0;
  let armed = false;
  const dismiss = () => {
    stopTimer(timer);
    clear();
  };
  /** @param {any} toast */
  const showToast = (toast) => {
    dismiss();
    show(toast, dismiss);
    timer = startTimer(dismiss);
    if (armed) return;
    // `onLeave` runs each function once, so the next page's first toast arms it again.
    armed = true;
    onLeave(() => {
      armed = false;
      dismiss();
    });
  };
  return Object.assign(showToast, { dismiss });
}

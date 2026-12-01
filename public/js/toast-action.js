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

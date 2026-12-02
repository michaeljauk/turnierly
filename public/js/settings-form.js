// The settings form: the time zones a select offers, and the closed box of a field that is wrong.
// Pure, so that a test can run it without a page.

/**
 * A field in a closed `details` box cannot show its own error: the browser blocks the submit and
 * has nothing visible to focus. Opens the box that holds the invalid control, so the browser
 * focuses the control and shows its message.
 * @param {{ closest?: (selector: string) => { setAttribute: (name: string, value: string) => void, open?: boolean } | null }} control
 */
export function revealInvalid(control) {
  const box = control.closest?.("details");
  if (box && !box.open) box.setAttribute("open", "");
}

/**
 * The message the browser shows for a logo address that is not an https address: the page's own
 * sentence instead of the browser's, which comes in the browser's language. An empty string
 * means valid, as `setCustomValidity` takes it. An empty field is valid: the logo is optional.
 * @param {string} value What the field holds.
 * @param {string} message The sentence for a wrong address.
 * @returns {string}
 */
export function logoValidity(value, message) {
  if (value === "") return "";
  try {
    return value.startsWith("https://") && new URL(value) ? "" : message;
  } catch {
    return message;
  }
}

/**
 * The choices of the time zone select: the zones of the page text, and the tournament's own zone
 * first when it is not among them (a tournament made before the select existed keeps its zone).
 * @param {string} current The zone the tournament has.
 * @param {Record<string, string>} zones Label by zone id.
 * @returns {[string, string][]} Pairs of zone id and label.
 */
export function zoneOptions(current, zones) {
  const known = Object.entries(zones);
  return current in zones ? known : [[current, current], ...known];
}

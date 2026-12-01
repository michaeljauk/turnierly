// The settings form: the time zones a select offers. Pure, so that a test can run it without a page.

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

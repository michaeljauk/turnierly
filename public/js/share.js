// What the share page decides, without the page: which helper link belongs to which field, how
// a link is sent (the phone's share sheet or WhatsApp), whether copying worked, and the code for
// the club website.

/**
 * @typedef {{ id: string, label: string, field?: number, revokedAt: string | null }} HelperLink
 * @typedef {{ linkId: string, url: string | null }} HelperUrl
 * @typedef {"ready" | "loading" | "lost"} LinkStatus
 * @typedef {{ id: string, label: string, status: LinkStatus, url: string | null }} ShownLink
 * @typedef {{ field: number, link: ShownLink | null }} FieldRow
 */

/** First wait before the addresses are asked for again after a failed load. Doubles each time. */
export const SHARE_RETRY_MS = 2000;
/** A load that takes longer is a failed load. */
export const SHARE_LOAD_TIMEOUT_MS = 10000;
/** The longest wait between two tries. */
export const SHARE_RETRY_MAX_MS = 30000;

/**
 * How long to wait before the next try, after `failures` failed loads in a row (1 or more).
 *
 * @param {number} failures
 * @returns {number}
 */
export function retryDelay(failures) {
  return Math.min(SHARE_RETRY_MAX_MS, SHARE_RETRY_MS * 2 ** (failures - 1));
}

/**
 * The fields of the tournament: 1 to the most fields a stage uses, at least one.
 *
 * @param {{ stages: { fields: number }[] }} state
 * @returns {number[]}
 */
export function fieldNumbers(state) {
  const count = Math.max(1, ...state.stages.map((stage) => stage.fields));
  return Array.from({ length: count }, (_, i) => i + 1);
}

/**
 * What the page can say about a link: an address, "lost" when the server reports that it cannot
 * show the link again, or "loading" while the server has not said anything about it yet.
 *
 * @param {{ id: string, label: string }} link
 * @param {Map<string, string | null>} urlOf
 * @returns {ShownLink}
 */
function shownLink(link, urlOf) {
  const { id, label } = link;
  if (!urlOf.has(id)) return { id, label, status: "loading", url: null };
  const url = urlOf.get(id) ?? null;
  return { id, label, status: url === null ? "lost" : "ready", url };
}

/**
 * One row per field with the newest working link of that field, and the older links: every
 * other working link, whether it has no field, a field the plan lost or a newer link in its row.
 *
 * @param {{ fields: number[], links: HelperLink[], urls: HelperUrl[] }} input
 * @returns {{ rows: FieldRow[], older: ShownLink[] }}
 */
export function helperRows({ fields, links, urls }) {
  const urlOf = new Map(urls.map((u) => [u.linkId, u.url]));
  const working = links
    .filter((link) => link.revokedAt === null)
    .map((link) => ({ field: link.field, shown: shownLink(link, urlOf) }));
  const rows = fields.map((field) => ({
    field,
    link: working.findLast((w) => w.field === field)?.shown ?? null,
  }));
  const inRows = new Set(rows.map((row) => row.link?.id));
  return { rows, older: working.filter((w) => !inRows.has(w.shown.id)).map((w) => w.shown) };
}

/**
 * True when the addresses do not belong to the working links of the snapshot: not loaded yet, or
 * a link was created or revoked since, e.g. by another organiser.
 *
 * @param {{ links: HelperLink[], urls: HelperUrl[] | null }} input
 * @returns {boolean}
 */
export function addressesStale({ links, urls }) {
  if (urls === null) return true;
  const working = links.filter((link) => link.revokedAt === null).map((link) => link.id);
  const known = new Set(urls.map((u) => u.linkId));
  return working.length !== known.size || working.some((id) => !known.has(id));
}

/**
 * How a link is sent: the share sheet of the phone where the browser has one, else a WhatsApp
 * link that opens the app or WhatsApp Web with the text.
 *
 * @param {{ canShare: boolean, text: string, url: string }} input
 * @returns {{ kind: "sheet", data: { text: string, url: string } } | { kind: "whatsapp", href: string }}
 */
export function sendWay({ canShare, text, url }) {
  if (canShare) return { kind: "sheet", data: { text, url } };
  return { kind: "whatsapp", href: `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}` };
}

/**
 * Copies `text`. "byHand" when the browser has no clipboard here (plain http on another host)
 * or refuses it: the page then selects the text for a long press.
 *
 * @param {{ clipboard: { writeText: (text: string) => Promise<void> } | undefined, text: string }} input
 * @returns {Promise<"copied" | "byHand">}
 */
export async function copyText({ clipboard, text }) {
  if (typeof clipboard?.writeText !== "function") return "byHand";
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "byHand";
  }
}

const ATTRIBUTE_ESCAPES = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" };

/**
 * The iframe for the club website (docs/embed.md).
 *
 * @param {{ url: string, title: string }} input
 * @returns {string}
 */
export function websiteCode({ url, title }) {
  const escape = (/** @type {string} */ value) =>
    value.replace(/[&"<>]/g, (char) => ATTRIBUTE_ESCAPES[/** @type {"&"} */ (char)]);
  return [
    `<iframe src="${escape(url)}" title="${escape(title)}"`,
    '  width="100%" height="420" loading="lazy" style="border: 0" data-turnierwand></iframe>',
  ].join("\n");
}

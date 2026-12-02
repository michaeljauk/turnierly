// What the share page decides, without the page: which helper link belongs to which field, how
// a link is sent (the phone's share sheet or WhatsApp), whether copying worked, and the code for
// the club website.

/**
 * @typedef {{ id: string, label: string, field?: number, revokedAt: string | null }} HelperLink
 * @typedef {{ linkId: string, url: string | null }} HelperUrl
 * @typedef {{ id: string, label: string, url: string | null }} ShownLink
 * @typedef {{ field: number, link: ShownLink | null }} FieldRow
 */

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
 * One row per field with the newest working link of that field, and the working links that
 * belong to no field of the plan.
 *
 * @param {{ fields: number[], links: HelperLink[], urls: HelperUrl[] }} input
 * @returns {{ rows: FieldRow[], others: ShownLink[] }}
 */
export function helperRows({ fields, links, urls }) {
  const urlOf = new Map(urls.map((u) => [u.linkId, u.url]));
  const working = links
    .filter((link) => link.revokedAt === null)
    .map((link) => ({
      field: link.field,
      shown: { id: link.id, label: link.label, url: urlOf.get(link.id) ?? null },
    }));
  const rows = fields.map((field) => ({
    field,
    link: working.findLast((w) => w.field === field)?.shown ?? null,
  }));
  const inRows = new Set(rows.map((row) => row.link?.id));
  return { rows, others: working.filter((w) => !inRows.has(w.shown.id)).map((w) => w.shown) };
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
    '  width="100%" height="480" loading="lazy" style="border: 0"></iframe>',
  ].join("\n");
}

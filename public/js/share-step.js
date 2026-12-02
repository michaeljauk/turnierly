// The share step of the organiser page: three cards by who gets the link (helpers per field,
// parents and spectators, the TV in the hall) and the code for the club website, folded away.
// The decisions live in share.js; this module only draws them and wires the buttons.

import { fmt, h, t, withLang } from "./core.js";
import { copyText, fieldNumbers, helperRows, sendWay, websiteCode } from "./share.js";
import { toast } from "./toast.js";
import { qrCode } from "./views.js";

const QR_SIZE = 168;

/**
 * @typedef {import("./share.js").ShownLink} ShownLink
 * @typedef {{
 *   plan: string, tv: string, tvSchedule: string, print: string, embed: string,
 *   helpers: import("./share.js").HelperUrl[],
 * }} ShareTargets
 * @typedef {{
 *   createLink: (input: { label: string, field?: number, replaces?: string }) => void,
 *   revokeLink: (link: ShownLink) => void,
 * }} LinkActions
 */

const button = (text, onClick, cls = "button ghost") =>
  h("button", { type: "button", class: cls, text, onClick });

/** Copies the text of `field`; a refusal selects it for a long press. */
function copyButton({ field, done }) {
  return button(t.share.copy, async () => {
    if ((await copyText({ clipboard: navigator.clipboard, text: field.value })) === "copied") {
      toast({ text: done });
      return;
    }
    field.select();
    toast({ text: t.share.copyByHand });
  });
}

/** "Per WhatsApp senden": the phone's share sheet, or a WhatsApp link where there is none. */
function sendControl({ text, url }) {
  const way = sendWay({ canShare: typeof navigator.share === "function", text, url });
  if (way.kind === "whatsapp") {
    return h("a", {
      class: "button",
      href: way.href,
      target: "_blank",
      rel: "noopener",
      text: t.share.whatsapp,
    });
  }
  return button(
    t.share.whatsapp,
    () =>
      navigator.share(way.data).catch(() => {
        // Closed without sending, or the sheet failed: the link stays on the page to copy.
      }),
    "button",
  );
}

/** A link with its QR code, the address to read and the buttons to pass it on. */
function linkPanel({ url, label, message }) {
  const field = h("input", {
    readonly: true,
    value: url,
    class: "mono",
    "aria-label": fmt(t.share.linkFor, { label }),
  });
  return h(
    "div",
    { class: "share-link" },
    h("div", { class: "qr" }, qrCode(url, QR_SIZE)),
    h(
      "div",
      { class: "share-body" },
      field,
      h(
        "div",
        { class: "share-actions" },
        message === null ? null : sendControl({ text: message, url }),
        copyButton({ field, done: t.share.copied }),
      ),
    ),
  );
}

/** One helper row: the link of a field, or the one tap that makes it. */
function helperRow({ title, field, link, name, actions }) {
  let body;
  if (link === null) {
    body = button(
      fmt(t.share.createForField, { field: title }),
      () => actions.createLink({ label: title, field }),
      "button",
    );
  } else if (link.url === null) {
    body = [
      h("p", { class: "hint", text: t.share.lost }),
      button(t.share.renew, () =>
        actions.createLink({
          label: link.label,
          ...(field === undefined ? {} : { field }),
          replaces: link.id,
        }),
      ),
    ];
  } else {
    body = [
      linkPanel({
        url: link.url,
        label: link.label,
        message: fmt(t.share.helperMessage, { name, label: link.label }),
      }),
      button(t.share.revoke, () => actions.revokeLink(link), "button ghost small"),
    ];
  }
  return h("li", { class: "share-row" }, h("h4", { text: title }), body);
}

function card(id, title, ...children) {
  return h(
    "section",
    { class: "share-card", "aria-labelledby": `share-${id}` },
    h("h3", { id: `share-${id}`, text: title }),
    ...children,
  );
}

function helpersCard({ snap, targets, actions }) {
  const name = snap.tournament.name;
  const { rows, others } = helperRows({
    fields: fieldNumbers(snap.state),
    links: snap.helperLinks ?? [],
    urls: targets.helpers,
  });
  return card(
    "helpers",
    t.share.helpersTitle,
    h("p", { class: "hint", text: t.share.helpersText }),
    h(
      "ul",
      { class: "share-rows" },
      rows.map((row) =>
        helperRow({
          title: fmt(t.common.field, { n: row.field }),
          field: row.field,
          link: row.link,
          name,
          actions,
        }),
      ),
    ),
    others.length === 0
      ? null
      : [
          h("h4", { text: t.share.otherLinks }),
          h(
            "ul",
            { class: "share-rows" },
            others.map((link) =>
              helperRow({ title: link.label, field: undefined, link, name, actions }),
            ),
          ),
        ],
  );
}

function publicCard({ snap, targets, publishHref }) {
  return card(
    "public",
    t.share.publicTitle,
    h("p", { class: "hint", text: t.share.publicText }),
    snap.visibility === "public"
      ? null
      : h(
          "p",
          { class: "share-note" },
          `${t.share.publicDraft} `,
          h("a", { href: withLang(publishHref), text: t.steps.publish }),
        ),
    linkPanel({
      url: targets.plan,
      label: t.share.publicTitle,
      message: fmt(t.share.publicMessage, { name: snap.tournament.name }),
    }),
    h("a", { class: "share-more", href: targets.print, text: t.share.print }),
  );
}

function tvCard({ targets }) {
  return card(
    "tv",
    t.share.tvTitle,
    h("p", { class: "hint", text: t.share.tvText }),
    linkPanel({ url: targets.tv, label: t.share.tvTitle, message: null }),
    h("a", { class: "share-more", href: targets.tvSchedule, text: t.share.tvSchedule }),
  );
}

function websiteBox({ snap, targets }) {
  const code = h("textarea", {
    readonly: true,
    rows: 3,
    class: "mono",
    "aria-label": t.share.websiteCode,
  });
  code.value = websiteCode({ url: targets.embed, title: snap.tournament.name });
  return h(
    "details",
    { class: "advanced share-website" },
    h("summary", { text: t.share.websiteTitle }),
    h("p", { class: "hint", text: t.share.websiteText }),
    code,
    h("div", { class: "share-actions" }, copyButton({ field: code, done: t.share.codeCopied })),
  );
}

/**
 * The share step. `targets` are the absolute addresses from the server, null until they load.
 *
 * @param {{ snap: any, targets: ShareTargets | null, actions: LinkActions, publishHref: string }} input
 */
export function shareStep({ snap, targets, actions, publishHref }) {
  return h(
    "div",
    { class: "share" },
    h("h2", { text: t.steps.share }),
    h("p", { class: "hint", text: t.share.intro }),
    targets === null
      ? h("p", { class: "muted", text: t.common.loading })
      : [
          helpersCard({ snap, targets, actions }),
          publicCard({ snap, targets, publishHref }),
          tvCard({ targets }),
          websiteBox({ snap, targets }),
        ],
  );
}

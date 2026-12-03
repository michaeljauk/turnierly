// Which matches the helper page shows and where, without the page. A link for one field
// (`?field=N`) shows that field only: the current match big, the next one below it, the rest
// folded. A tournament with one field is shown the same way, whatever the link. Without a field
// link, a tournament with several fields shows every field, grouped by field.

import { hasSeveralFields } from "./field-chip.js";
import { fieldFree } from "./field-free.js";

/** At most this many upcoming matches show in the view of all fields, as before. */
const ALL_UPCOMING = 4;
/** At most this many finished matches show, newest first. */
const RECENT = 2;
/** At most this many upcoming matches of one field wait in the folded part. */
const FIELD_UPCOMING = 4;

/**
 * @typedef {{ id: string, field: number, status: string }} ViewMatch
 * @typedef {{ matches: ViewMatch[], live: string[], recent: string[] }} ViewSnapshot
 * @typedef {{ match: ViewMatch, kind: "live" | "upcoming" | "done", canStart: boolean, lead: boolean }} Card
 *   `canStart`: the card offers Anpfiff. `lead`: the one start button that is solid.
 * @typedef {{ kind: "field", field: number, current: Card | null, next: Card | null, more: Card[] }} FieldView
 * @typedef {{ kind: "all", fields: { field: number, cards: Card[] }[] }} AllView
 */

/**
 * The field of a helper link, from the address (`?field=N`), or null for every field.
 *
 * @param {string} search `location.search`
 * @returns {number | null}
 */
export function fieldOf(search) {
  const value = new URLSearchParams(search).get("field");
  if (value === null || !/^[1-9]\d{0,2}$/.test(value)) return null;
  return Number(value);
}

/**
 * The address of a helper link: for one field it opens that field only.
 *
 * @param {{ origin: string, token: string, field: number | null }} link
 * @returns {string}
 */
export function helperLinkUrl({ origin, token, field }) {
  return `${origin}/h/${token}${field === null ? "" : `?field=${field}`}`;
}

/**
 * Whether the link that was just created can still be handed out: the plan lists it and it is not
 * revoked. A link that another device revoked must not keep offering its address.
 *
 * @param {string} linkId
 * @param {{ id: string, revokedAt?: string | null }[]} links
 * @returns {boolean}
 */
export const isLinkActive = (linkId, links) =>
  links.some((link) => link.id === linkId && !link.revokedAt);

/**
 * The fields of the plan, in order.
 *
 * @param {ViewSnapshot} snapshot
 * @returns {number[]}
 */
export function planFields(snapshot) {
  return [...new Set(snapshot.matches.map((m) => m.field))].sort((a, b) => a - b);
}

/**
 * The field the page shows: the field of the link if the plan has it, else null for every field.
 * A link for a field that the plan lost (the organiser changed the fields) must not end in a
 * view with no card and no way to another field.
 *
 * @param {ViewSnapshot} snapshot
 * @param {number | null} field the field of the link
 * @returns {number | null}
 */
export function shownField(snapshot, field) {
  return field !== null && planFields(snapshot).includes(field) ? field : null;
}

/**
 * The field of a plan that has one field, else null.
 *
 * @param {ViewSnapshot} snapshot
 * @returns {number | null}
 */
function soleField(snapshot) {
  return hasSeveralFields(snapshot.matches) ? null : (snapshot.matches[0]?.field ?? null);
}

/**
 * What the helper page shows.
 *
 * @param {ViewSnapshot} snapshot
 * @param {number | null} field the field of the link, null for every field
 * @returns {FieldView | AllView}
 */
export function helperView(snapshot, field) {
  const shown = field ?? soleField(snapshot);
  return shown === null ? allFields(snapshot) : oneField(snapshot, shown);
}

/**
 * @param {ViewMatch} match
 * @param {Card["kind"]} kind
 * @param {{ canStart?: boolean, lead?: boolean }} [flags]
 * @returns {Card}
 */
const card = (match, kind, { canStart = false, lead = false } = {}) => ({
  match,
  kind,
  canStart,
  lead,
});

/**
 * @param {ViewSnapshot} snapshot
 * @returns {ViewMatch[]}
 */
function recentMatches(snapshot) {
  const byId = new Map(snapshot.matches.map((m) => [m.id, m]));
  return snapshot.recent.flatMap((id) => byId.get(id) ?? []);
}

/**
 * One field. The current match is the live one, else the next to start.
 *
 * @param {ViewSnapshot} snapshot
 * @param {number} field
 * @returns {FieldView}
 */
function oneField(snapshot, field) {
  const onField = snapshot.matches.filter((m) => m.field === field);
  const live = onField.filter((m) => m.status === "live");
  const upcoming = onField.filter((m) => m.status === "scheduled");
  const done = recentMatches(snapshot)
    .filter((m) => m.field === field)
    .slice(0, RECENT);
  const free = fieldFree(snapshot.matches, field);
  const upcomingCards = upcoming.map((m, i) =>
    card(m, "upcoming", { canStart: free, lead: i === 0 }),
  );
  const [first, ...otherLive] = live.map((m) => card(m, "live"));
  const current = first ?? upcomingCards.shift() ?? null;
  const next = upcomingCards.shift() ?? null;
  return {
    kind: "field",
    field,
    current,
    next: next && { ...next, lead: false },
    more: [
      ...otherLive,
      ...upcomingCards.slice(0, FIELD_UPCOMING).map((c) => ({ ...c, lead: false })),
      ...done.map((m) => card(m, "done")),
    ],
  };
}

/**
 * Every field, grouped by field: the live matches, the next matches of the plan and the newest
 * finished ones. A field with a live match offers no Anpfiff (`fieldFree`).
 *
 * @param {ViewSnapshot} snapshot
 * @returns {AllView}
 */
function allFields(snapshot) {
  const byId = new Map(snapshot.matches.map((m) => [m.id, m]));
  const live = snapshot.live.flatMap((id) => byId.get(id) ?? []);
  const upcoming = snapshot.matches.filter((m) => m.status === "scheduled").slice(0, ALL_UPCOMING);
  const done = recentMatches(snapshot).slice(0, RECENT);
  const fields = planFields(snapshot).map((field) => {
    const mine = (/** @type {ViewMatch[]} */ list) => list.filter((m) => m.field === field);
    const canStart = fieldFree(snapshot.matches, field);
    const cards = [
      ...mine(live).map((m) => card(m, "live")),
      ...mine(upcoming).map((m, i) => card(m, "upcoming", { canStart, lead: i === 0 })),
      ...mine(done).map((m) => card(m, "done")),
    ];
    return { field, cards };
  });
  return { kind: "all", fields: fields.filter((f) => f.cards.length > 0) };
}

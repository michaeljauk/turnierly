// Building blocks of the public views (plan, TV, print, embed): match lists, group tables, the
// final ranking, the schedule and the QR code. They read the v1 snapshot (docs/api.md).

import {
  fill,
  fmt,
  h,
  index,
  matchContext,
  participantName,
  scoreText,
  penaltyText,
  t,
  teamName,
} from "./core.js";
import { emptyText, planPending } from "./empty-states.js";
import { fieldLabel, fieldNounOf, fieldShort, fieldWord, hasSeveralFields } from "./fields.js";
import { kickOff } from "./kick-off.js";
import { qrPath } from "./qr.js";
import { scoreParts } from "./score.js";

const SVG = "http://www.w3.org/2000/svg";

/** True when the match involves the team (as a decided participant). */
export const hasTeam = (match, teamId) =>
  (match.home.kind === "team" && match.home.teamId === teamId) ||
  (match.away.kind === "team" && match.away.teamId === teamId);

/** Matches by id, kept in the order of `ids`, filtered by group and team. */
export function pick(snapshot, ids, filter = {}) {
  const matches = index(snapshot).matches;
  return ids
    .map((id) => matches.get(id))
    .filter(Boolean)
    .filter((m) => !filter.group || m.groupId === filter.group)
    .filter((m) => !filter.team || hasTeam(m, filter.team));
}

/**
 * One match as a list item: time, field, context, teams, score. The field shows only in a
 * tournament with several fields, and not where `options.field` is false (a lane that its
 * heading names already).
 */
export function matchItem(snapshot, match, options = {}) {
  const live = match.status === "live";
  const withField = options.field !== false && hasSeveralFields(snapshot.matches);
  const score = scoreText(match);
  return h(
    "li",
    { class: `match ${match.status}`, "data-match": match.id },
    h(
      "div",
      { class: "match-meta" },
      h("span", { class: "match-time" }, kickOff(match)),
      withField
        ? h("span", {
            class: "match-field",
            text: fieldLabel(t, fieldNounOf(snapshot), match.field),
          })
        : null,
      h("span", { class: "match-context", text: matchContext(snapshot, match) }),
      options.number === false
        ? null
        : h("span", {
            class: "match-number",
            text: fmt(t.common.matchNumber, { n: match.number }),
          }),
    ),
    h(
      "div",
      { class: "match-teams" },
      h("span", { class: "team home", text: participantName(snapshot, match.home, options.short) }),
      h(
        "span",
        { class: `score${score ? "" : " empty"}`, "aria-label": score || undefined },
        score || "-:-",
      ),
      h("span", { class: "team away", text: participantName(snapshot, match.away, options.short) }),
    ),
    live ? h("span", { class: "live-badge", text: t.plan.statusLive }) : null,
  );
}

/** A list of matches, or the empty text. */
export function matchList(snapshot, matches, emptyText, options = {}) {
  if (matches.length === 0) return h("p", { class: "muted empty", text: emptyText });
  return h(
    "ol",
    { class: "matches" },
    matches.map((m) => matchItem(snapshot, m, options)),
  );
}

/** Small hint under a team in a table: "direkter Vergleich", "wartet auf Los", the reason. */
function rowHint(row) {
  const parts = [];
  if (row.decidedBy) {
    parts.push(fmt(t.plan.decidedBy, { criterion: t.criteria[row.decidedBy] ?? row.decidedBy }));
  }
  if (row.needsDecider) {
    parts.push(fmt(t.plan.waitsFor, { criterion: t.criteria[row.needsDecider] }));
  }
  if (row.shared) parts.push(t.plan.shared);
  if (row.overrideReason) parts.push(row.overrideReason);
  return parts.length === 0 ? null : h("small", { class: "row-hint", text: parts.join(" · ") });
}

/** The table of a group. While a match runs, the live table with a marker. */
export function groupTable(snapshot, group, options = {}) {
  const live = group.liveTable;
  const rows = live ? live.rows : group.table.rows;
  const highlight = options.team;
  return h(
    "div",
    { class: "group-table" },
    h(
      "h3",
      {},
      group.name,
      live ? h("span", { class: "live-badge", text: t.plan.liveTable }) : null,
      !live && !group.table.complete && group.table.rows.some((r) => r.played > 0)
        ? h("span", { class: "tag", text: t.plan.provisional })
        : null,
    ),
    h(
      "table",
      { class: "standings" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col", class: "num", text: "#" }),
          h("th", { scope: "col", class: "name", text: t.plan.team }),
          h("th", { scope: "col", class: "num", title: t.plan.played, text: t.plan.played }),
          options.compact ? null : h("th", { scope: "col", class: "num wdl", text: t.plan.won }),
          options.compact ? null : h("th", { scope: "col", class: "num wdl", text: t.plan.drawn }),
          options.compact ? null : h("th", { scope: "col", class: "num wdl", text: t.plan.lost }),
          h("th", { scope: "col", class: "num", text: t.plan.goals }),
          h("th", { scope: "col", class: "num", text: t.plan.difference }),
          h("th", { scope: "col", class: "num pts", text: t.plan.pointsShort }),
        ),
      ),
      h(
        "tbody",
        {},
        rows.map((row) =>
          h(
            "tr",
            { class: row.teamId === highlight ? "highlight" : undefined },
            h("td", { class: "num", text: `${row.rank}.` }),
            h(
              "th",
              { scope: "row", class: "name" },
              h("span", { text: teamName(snapshot, row.teamId, options.short) }),
              options.hints === false ? null : rowHint(row),
            ),
            h("td", { class: "num", text: row.played }),
            options.compact ? null : h("td", { class: "num wdl", text: row.won }),
            options.compact ? null : h("td", { class: "num wdl", text: row.drawn }),
            options.compact ? null : h("td", { class: "num wdl", text: row.lost }),
            h("td", { class: "num", text: `${row.goalsFor}:${row.goalsAgainst}` }),
            h("td", {
              class: "num",
              text: row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference,
            }),
            h("td", { class: "num pts", text: row.points }),
          ),
        ),
      ),
    ),
  );
}

/**
 * Tables of all groups, of one (`options.group`) or of the listed ones (`options.groups`, ids).
 * Groups without rows (a later stage not reached) are left out.
 */
export function groupTables(snapshot, options = {}) {
  const groups = snapshot.groups
    .filter((g) => !options.group || g.id === options.group)
    .filter((g) => !options.groups || options.groups.includes(g.id))
    .filter((g) => (g.liveTable?.rows ?? g.table.rows).length > 0);
  if (groups.length === 0) {
    return h("p", { class: "muted empty", text: emptyText(snapshot, "noResults", t.plan) });
  }
  return h(
    "div",
    { class: "tables" },
    groups.map((g) => groupTable(snapshot, g, options)),
  );
}

/** The final ranking. Empty until the first place is known. */
export function rankingTable(snapshot) {
  const rows = snapshot.finalRanking.rows;
  // Before any place is decided by a match or a final group, every row is a shared group rank.
  const decided = snapshot.finalRanking.complete || rows.some((r) => r.decidedBy !== "groupRank");
  if (rows.length === 0 || !decided || planPending(snapshot)) {
    return h("p", { class: "muted empty", text: emptyText(snapshot, "rankingPending", t.plan) });
  }
  return h(
    "div",
    { class: "ranking" },
    snapshot.finalRanking.complete ? null : h("p", { class: "tag", text: t.plan.provisional }),
    h(
      "table",
      { class: "standings" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col", class: "num", text: t.plan.place }),
          h("th", { scope: "col", class: "name", text: t.plan.team }),
        ),
      ),
      h(
        "tbody",
        {},
        rows.map((row) =>
          h(
            "tr",
            {},
            h("td", { class: "num", text: `${row.place}.` }),
            h(
              "th",
              { scope: "row", class: "name" },
              teamName(snapshot, row.teamId),
              row.shared ? h("small", { class: "row-hint", text: t.plan.shared }) : null,
            ),
          ),
        ),
      ),
    ),
  );
}

/** Text that wraps to two lines at most in the TV view; the cell title keeps the full text. */
const clamped = (text, extraClass = "") =>
  h("span", { class: extraClass ? `clamp ${extraClass}` : "clamp", text });

/** Longest group or stage label ("Gruppe A") that keeps the full type in the TV group column. */
const SHORT_LABEL_LENGTH = 8;

/** The group or stage cell: a longer label ("Finalrunde") gets a class that shrinks its type. */
function contextCell(snapshot, match, withFieldChip) {
  const label = matchContext(snapshot, match);
  return h(
    "td",
    { title: label },
    clamped(label, label.length > SHORT_LABEL_LENGTH ? "long-label" : ""),
    withFieldChip ? fieldChip(match, fieldNounOf(snapshot)) : null,
  );
}

/** "Feld 1" as a small chip. The style sheet shows it where the field column is hidden. */
export const fieldChip = (match, noun) =>
  h("span", { class: "field-chip", text: fieldLabel(t, noun, match.field) });

/**
 * The heading of the final stage in the print view. It names the field when the tournament has
 * several fields and the stage uses one of them.
 *
 * @param {{ field: number }[]} all Every match of the tournament.
 * @param {{ field: number }[]} stage The matches of the final stage.
 * @param {string} noun What the tournament calls a field (`fieldNounOf`).
 */
export function bracketHeading(all, stage, noun) {
  const fields = [...new Set(stage.map((m) => m.field))];
  return hasSeveralFields(all) && fields.length === 1
    ? `${t.common.bracketStage} · ${fieldLabel(t, noun, fields[0])}`
    : t.common.bracketStage;
}

function nameCell(snapshot, participant, options) {
  const name = participantName(snapshot, participant, options.short);
  return h(
    "td",
    { title: options.short ? participantName(snapshot, participant) : undefined },
    clamped(name),
  );
}

const liveBadge = (m) =>
  m.status === "live" ? h("span", { class: "live-badge", text: t.plan.statusLive }) : null;

/** " (4:3 n. N.)" after a shoot-out, else nothing. */
const shootOut = (m) =>
  m.score && m.penalties
    ? [" ", h("span", { class: "score-pen", text: `(${scoreParts(m, penaltyText).penalty})` })]
    : null;

/**
 * The whole schedule as a table, filtered. The field column is hidden in a tournament with one
 * field; `options.hideField` decides where `snapshot` holds only some of the matches. The time
 * column shows the expected time next to a late match's plan, except with `options.planOnly`
 * (print).
 */
export function scheduleTable(snapshot, filter = {}, options = {}) {
  const matches = pick(
    snapshot,
    snapshot.matches.map((m) => m.id),
    filter,
  );
  if (matches.length === 0) {
    return h("p", { class: "muted empty", text: emptyText(snapshot, "noMatches", t.plan) });
  }
  const withFieldChip = hasSeveralFields(snapshot.matches);
  const hideField = options.hideField ?? !withFieldChip;
  const noun = fieldNounOf(snapshot);
  const wrap = h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: `schedule${hideField ? " no-field" : ""}` },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col", class: "num", text: t.schedule.match }),
          h("th", { scope: "col", text: t.schedule.time }),
          h("th", { scope: "col", text: fieldWord(t, noun) }),
          h("th", { scope: "col", text: t.schedule.group }),
          h("th", { scope: "col", text: t.schedule.home }),
          h("th", { scope: "col", text: t.schedule.away }),
          h("th", { scope: "col", class: "num", text: t.schedule.result }),
        ),
      ),
      h(
        "tbody",
        {},
        matches.map((m) =>
          h(
            "tr",
            {
              class: `${m.status}${filter.team && hasTeam(m, filter.team) ? " highlight" : ""}`,
            },
            h("td", { class: "num", text: m.number }),
            h("td", { class: "time" }, kickOff(m, { planOnly: options.planOnly })),
            h("td", {
              text: options.fieldShort ? fieldShort(t, noun, m.field) : m.field,
            }),
            contextCell(snapshot, m, withFieldChip),
            nameCell(snapshot, m.home, options),
            nameCell(snapshot, m.away, options),
            h(
              "td",
              { class: "num score-cell" },
              m.score ? scoreParts(m, penaltyText).main : null,
              !m.score && options.boxes
                ? h(
                    "span",
                    { class: "score-boxes" },
                    h("span", { class: "box" }),
                    ":",
                    h("span", { class: "box" }),
                  )
                : null,
              // The penalty text sits on its own line where `penaltyBelow` is set (TV full), so
              // the badge comes first there; elsewhere the badge ends the line.
              options.penaltyBelow ? [liveBadge(m), shootOut(m)] : [shootOut(m), liveBadge(m)],
            ),
          ),
        ),
      ),
    ),
  );
  // The widest match number sets the width of the number column (TV full view).
  if (options.numberDigits) wrap.style.setProperty("--nr-digits", String(options.numberDigits));
  return wrap;
}

/** A QR code as an inline SVG element. */
export function qrCode(text, size = 160) {
  const { d, size: box } = qrPath(text);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${box} ${box}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", fmt(t.common.qrAlt, { url: text }));
  svg.setAttribute("shape-rendering", "crispEdges");
  const bg = document.createElementNS(SVG, "rect");
  bg.setAttribute("width", String(box));
  bg.setAttribute("height", String(box));
  bg.setAttribute("fill", "#fff");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "#000");
  svg.append(bg, path);
  return svg;
}

/** Name, date, venue and sponsor in the page header. */
export function renderHeader(snapshot, dateText) {
  const tour = snapshot.tournament;
  const name = document.querySelector('[data-slot="name"]');
  if (name) name.textContent = tour.name;
  const date = document.querySelector('[data-slot="date"]');
  if (date) date.textContent = dateText(tour.date);
  const venue = document.querySelector('[data-slot="venue"]');
  if (venue) venue.textContent = tour.venue ?? "";
  const sponsor = document.querySelector('[data-slot="sponsor"]');
  if (!sponsor) return;
  if (!tour.sponsor) {
    sponsor.hidden = true;
    sponsor.replaceChildren();
    return;
  }
  sponsor.hidden = false;
  fill(
    sponsor,
    h("span", { class: "sponsor-label", text: t.plan.sponsoredBy }),
    tour.sponsor.logoUrl
      ? h("img", {
          src: tour.sponsor.logoUrl,
          alt: tour.sponsor.name,
          class: "sponsor-logo",
          referrerpolicy: "no-referrer",
        })
      : null,
    tour.sponsor.logoUrl ? null : h("span", { class: "sponsor-name", text: tour.sponsor.name }),
  );
}

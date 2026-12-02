// The public plan: live match, next matches, results, tables, final ranking and the schedule,
// filtered by group and team through the URL (?group=&team=). Live over the WebSocket.

import { dateText, fill, h, readData, showConnection, slot, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import { connectShared } from "./live-pool.js";
import "./nav.js";
import { pageLife } from "./page.js";
import {
  groupTables,
  matchList,
  pick,
  qrCode,
  rankingTable,
  renderHeader,
  scheduleTable,
} from "./views.js";

let snapshot = readData("turnierwand-snapshot");
const slug = location.pathname.split("/")[2];
const form = slot("filters");

function filterFromUrl() {
  const params = new URLSearchParams(location.search);
  return { group: params.get("group") ?? "", team: params.get("team") ?? "" };
}

function fillSelect(select, options, value) {
  const first = select.options[0];
  select.replaceChildren(
    first,
    ...options.map(([id, label]) => h("option", { value: id, text: label })),
  );
  select.value = options.some(([id]) => id === value) ? value : "";
}

/** False once nav.js left this page: nothing draws into the next one (page.js). */
const life = pageLife();

function render() {
  if (!snapshot || !life.alive) return;
  const filter = filterFromUrl();
  renderHeader(snapshot, dateText);
  fillSelect(
    form.elements.group,
    snapshot.groups.map((g) => [g.id, g.name]),
    filter.group,
  );
  fillSelect(
    form.elements.team,
    [...snapshot.teams].sort((a, b) => a.name.localeCompare(b.name)).map((x) => [x.id, x.name]),
    filter.team,
  );
  fill(
    slot("live"),
    matchList(
      snapshot,
      pick(snapshot, snapshot.live, filter),
      emptyText(snapshot, "noLive", t.plan),
    ),
  );
  fill(
    slot("next"),
    matchList(
      snapshot,
      pick(snapshot, snapshot.next, filter).slice(0, 5),
      emptyText(snapshot, "noNext", t.plan),
    ),
  );
  fill(
    slot("recent"),
    matchList(
      snapshot,
      pick(snapshot, snapshot.recent, filter).slice(0, 5),
      emptyText(snapshot, "noResults", t.plan),
    ),
  );
  const hidden = snapshot.tournament.hideRanking;
  for (const section of document.querySelectorAll("[data-section]")) section.hidden = hidden;
  if (!hidden) {
    fill(slot("tables"), groupTables(snapshot, { group: filter.group, team: filter.team }));
    fill(slot("ranking"), rankingTable(snapshot));
  }
  fill(slot("schedule"), scheduleTable(snapshot, filter));
}

form.addEventListener("change", () => {
  const params = new URLSearchParams(location.search);
  for (const name of ["group", "team"]) {
    const value = form.elements[name].value;
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
  render();
});
form.addEventListener("submit", (event) => event.preventDefault());

const qrUrl = new URL(location.pathname, location.origin);
if (new URLSearchParams(location.search).get("lang") === "en") qrUrl.searchParams.set("lang", "en");
fill(slot("qr"), qrCode(qrUrl.href, 168));

render();
connectShared({
  wsPath: `/api/v1/tournaments/${slug}/ws`,
  pollPath: `/api/v1/tournaments/${slug}`,
  goneState: "notPublic",
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    render();
  },
  onStatus: (state) => showConnection(state, snapshot),
});

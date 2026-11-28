// The embed widget: /t/<slug>/embed?view=table|matches|next&group=<id>. Compact, live, and it
// tells the parent page its height (message "turnierly:height"), see docs/embed.md.

import { fill, readData, slot, t } from "./core.js";
import { connectLive } from "./live.js";
import { groupTables, matchList, pick, scheduleTable } from "./views.js";

let snapshot = readData("turnierly-snapshot");
const page = readData("turnierly-page") ?? { view: "matches", group: "" };
const slug = location.pathname.split("/")[2];
const target = slot("embed");

function render() {
  if (!snapshot || !target) return;
  const filter = { group: page.group || "" };
  if (page.view === "table") {
    fill(target, groupTables(snapshot, { group: filter.group, compact: true, hints: true }));
  } else if (page.view === "next") {
    fill(
      target,
      matchList(
        snapshot,
        [...pick(snapshot, snapshot.live, filter), ...pick(snapshot, snapshot.next, filter)].slice(
          0,
          5,
        ),
        t.plan.noNext,
      ),
    );
  } else {
    fill(target, scheduleTable(snapshot, filter));
  }
  reportHeight();
}

let lastHeight = 0;
function reportHeight() {
  const height = Math.ceil(document.documentElement.scrollHeight);
  if (height === lastHeight || window.parent === window) return;
  lastHeight = height;
  window.parent.postMessage({ type: "turnierly:height", slug, height }, "*");
}
new ResizeObserver(reportHeight).observe(document.body);

render();
connectLive({
  wsPath: `/api/v1/tournaments/${slug}/ws`,
  pollPath: `/api/v1/tournaments/${slug}`,
  version: snapshot?.version ?? -1,
  onSnapshot: (next) => {
    snapshot = next;
    render();
  },
});

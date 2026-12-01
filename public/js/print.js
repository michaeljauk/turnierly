// The print view: A4 portrait through print CSS. Schedule per group and per final stage with
// empty score boxes for unplayed matches, the group tables and a QR code to the live plan.

import { dateText, fill, fmt, h, readData, slot, t } from "./core.js";
import { emptyText } from "./empty-states.js";
import { groupTables, qrCode, renderHeader, scheduleTable } from "./views.js";

const snapshot = readData("turnierwand-snapshot");

function render() {
  if (!snapshot) return;
  renderHeader(snapshot, dateText);
  const parts = [];
  for (const group of snapshot.groups) {
    if (!snapshot.matches.some((m) => m.groupId === group.id)) continue;
    parts.push(
      h(
        "section",
        { class: "print-group" },
        h("h3", { text: group.name }),
        scheduleTable(snapshot, { group: group.id }, { boxes: true }),
      ),
    );
  }
  const knockout = snapshot.matches.filter((m) => !m.groupId);
  if (knockout.length > 0) {
    const fields = [...new Set(knockout.map((m) => m.field))].sort((a, b) => a - b);
    parts.push(
      h(
        "section",
        { class: "print-group" },
        h("h3", {
          text:
            fields.length > 1
              ? t.common.bracketStage
              : `${t.common.bracketStage} · ${fmt(t.common.field, { n: fields[0] })}`,
        }),
        scheduleTable(
          {
            ...snapshot,
            matches: knockout,
          },
          {},
          { boxes: true },
        ),
      ),
    );
  }
  fill(
    slot("schedule"),
    parts.length
      ? parts
      : h("p", { class: "muted", text: emptyText(snapshot, "noMatches", t.plan) }),
  );
  const tables = slot("tables");
  if (tables && !snapshot.tournament.hideRanking) fill(tables, groupTables(snapshot));
  const url = new URL(location.pathname.replace(/\/print$/, ""), location.origin);
  fill(slot("qr"), qrCode(url.href, 120));
}

for (const button of document.querySelectorAll('[data-action="print"]')) {
  button.addEventListener("click", () => window.print());
}
render();

// @ts-nocheck: runs in the browser; DOM types would clash with the Workers types of this repo.
/**
 * Runs inside the page. Collects what a person in the stands would miss: text too small, boxes
 * that leave their panel, text that a box cuts off, rows too low, a live match off screen and an
 * empty band. Selectors name the markup of the TV page.
 *
 * `live` names the matches that run (`id` and plan `number`). Each one must be fully shown on every
 * panel: in a lane, in a plan row or in the ticker. A name may end in an ellipsis in the ticker and
 * in a plan row; the score never may. `scrolls` is true for a phone, where the page scrolls and
 * only the cut-off check counts.
 */
export function inspectScreen({ limits, live, scrolls }) {
  const violations = [];
  const screen = document.querySelector("main.tv-screen");
  const shown = (el) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return (
      style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0
    );
  };
  const all = (selector) => [...screen.querySelectorAll(selector)].filter(shown);
  const label = (el) =>
    `${el.tagName.toLowerCase()}.${el.className || "-"} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
  const size = (el) => parseFloat(getComputedStyle(el).fontSize);

  const spans = [];
  const walker = document.createTreeWalker(screen, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !(node.textContent ?? "").trim() || !shown(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.height === 0) continue;
    spans.push({ top: box.top, bottom: box.bottom });
    if (size(parent) < limits.text - 0.01) {
      violations.push(`text ${size(parent).toFixed(1)}px under ${limits.text}px: ${label(parent)}`);
    }
  }
  for (const el of all("svg")) {
    const box = el.getBoundingClientRect();
    spans.push({ top: box.top, bottom: box.bottom });
  }

  const tooSmall = (selector, min, what) => {
    for (const el of all(selector)) {
      if (size(el) < min - 0.01)
        violations.push(`${what} ${size(el).toFixed(1)}px under ${min}px: ${label(el)}`);
    }
  };
  tooSmall(".lane-live .team, .lane-next .team", limits.matchName, "match name");
  tooSmall(".lane-live .score", limits.liveScore, "live score");
  tooSmall(
    ".standings tbody th.name span, .schedule tbody td:nth-child(n+5):nth-child(-n+6) .clamp",
    limits.rowName,
    "row name",
  );
  tooSmall(".tv-ticker .team", limits.tickerName, "ticker name");
  tooSmall(".tv-ticker .score", limits.rowName, "ticker score");
  for (const row of all(".standings tbody tr, .schedule tbody tr")) {
    const height = row.getBoundingClientRect().height;
    if (height < limits.row - 0.5)
      violations.push(`row ${height.toFixed(1)}px under ${limits.row}px: ${label(row)}`);
  }

  for (const panel of all(".tv-panel")) {
    const frame = panel.getBoundingClientRect();
    if (panel.scrollHeight > panel.clientHeight + 1 || panel.scrollWidth > panel.clientWidth + 1) {
      violations.push(`panel content clipped: ${label(panel)}`);
    }
    for (const el of panel.querySelectorAll("*")) {
      if (!shown(el)) continue;
      const box = el.getBoundingClientRect();
      if (
        box.left < frame.left - 1 ||
        box.right > frame.right + 1 ||
        box.top < frame.top - 1 ||
        box.bottom > frame.bottom + 1
      ) {
        violations.push(`box leaves its panel: ${label(el)}`);
      }
    }
  }
  // A name may end in an ellipsis (its cell has a title with the whole name). Nothing else may.
  for (const el of all("*")) {
    if (el.closest(".clamp, [title]") || getComputedStyle(el).overflowX === "visible") continue;
    if (el.scrollWidth > el.clientWidth + 1 && (el.textContent ?? "").trim()) {
      violations.push(`text cut off: ${label(el)}`);
    }
  }
  const doc = document.documentElement;
  if (doc.scrollHeight > window.innerHeight + 1 || doc.scrollWidth > window.innerWidth + 1) {
    violations.push(
      `page scrolls: ${doc.scrollWidth}x${doc.scrollHeight} in ${window.innerWidth}x${window.innerHeight}`,
    );
  }

  const inWindow = (box) =>
    box.top >= -1 &&
    box.bottom <= window.innerHeight + 1 &&
    box.left >= -1 &&
    box.right <= window.innerWidth + 1;
  const inside = (box, frame) =>
    box.left >= frame.left - 1 &&
    box.right <= frame.right + 1 &&
    box.top >= frame.top - 1 &&
    box.bottom <= frame.bottom + 1;
  /** True when no ancestor that clips its content hides a part of `el`. */
  const unclipped = (el) => {
    const box = el.getBoundingClientRect();
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      if (!inside(box, node.getBoundingClientRect())) return false;
    }
    return true;
  };
  const whole = (el, nameMayEnd) => {
    const box = el.getBoundingClientRect();
    if (!scrolls && !inWindow(box)) return false;
    if (!unclipped(el)) return false;
    return nameMayEnd || el.scrollWidth <= el.clientWidth + 1;
  };
  /** A live match is shown when one of its places has every part whole. */
  const matchShown = ({ id, number }) => {
    const places = [
      ...all(`[data-match="${id}"]`).map((root) => ({
        parts: [...root.querySelectorAll(".team")].map((el) => [el, !!el.closest(".tv-ticker")]),
        score: root.querySelector(".score"),
      })),
      ...all(".schedule tr.live")
        .filter((row) => row.querySelector("td.num")?.textContent === String(number))
        .map((row) => ({
          parts: [...row.querySelectorAll(".clamp")].map((el) => [el, true]),
          score: row.querySelector("td.score-cell"),
        })),
    ];
    return places.some(
      ({ parts, score }) =>
        score !== null &&
        parts.length > 0 &&
        whole(score, false) &&
        parts.every((p) => whole(...p)),
    );
  };
  const liveMissing = live.filter((match) => !matchShown(match)).map((match) => match.id);

  /** The footer ticker: how many lines hold the live matches, and how much of each name shows. */
  const ticks = all(".tv-ticker .tick");
  const measure = document.createElement("canvas").getContext("2d");
  /** Characters of `el` that show before its ellipsis. */
  const visibleChars = (el) => {
    const text = el.textContent ?? "";
    const style = getComputedStyle(el);
    measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    let chars = 0;
    while (
      chars < text.length &&
      measure.measureText(`${text.slice(0, chars + 1)}\u2026`).width <= el.clientWidth
    ) {
      chars++;
    }
    return chars;
  };
  /** Labels that name a field. With one field there must be none. */
  const fieldLabels = all(".tick-field, .lane-field, .match-field, .schedule th:nth-child(3)");
  /** The most lines that a team name of a live or next match in a lane uses. */
  const nameLines = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  };
  const panelBoxes = all(".tv-panel").map((panel) => panel.getBoundingClientRect());
  const ticker = {
    items: ticks.length,
    rows: new Set(ticks.map((el) => Math.round(el.getBoundingClientRect().top))).size,
    shortestCutName: Math.min(
      ...ticks
        .flatMap((tick) => [...tick.querySelectorAll(".team")])
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map(visibleChars),
    ),
    names: ticks
      .flatMap((tick) => [...tick.querySelectorAll(".team")])
      .map((el) => ({ text: el.textContent ?? "", title: el.title })),
  };

  spans.sort((a, b) => a.top - b.top);
  let reached = spans[0]?.bottom ?? 0;
  let widest = { from: 0, to: 0 };
  const gap = (from, to) => {
    if (to - from > widest.to - widest.from) widest = { from, to };
  };
  for (const span of spans) {
    gap(reached, span.top);
    reached = Math.max(reached, span.bottom);
  }
  gap(reached, window.innerHeight);

  return {
    violations,
    liveMissing,
    emptyBand: (widest.to - widest.from) / window.innerHeight,
    emptyBandAt: [Math.round(widest.from), Math.round(widest.to)],
    ticker,
    fieldLabels: fieldLabels.length,
    laneLineFields: all(".lane .match-field").length,
    liveNameLines: Math.max(0, ...all(".lane .team").map(nameLines)),
    sideBySide: panelBoxes.length === 2 && Math.abs(panelBoxes[0].top - panelBoxes[1].top) < 2,
    rotation: screen.querySelectorAll(".tv-progress li").length,
    panels: all(".tv-panel").map((panel) => panel.dataset.slot.replace("panel-", "")),
  };
}

// Search and shortcuts of the organiser command palette without DOM access, so tests can import
// them. palette.js builds the dialog around them.

/** Lowercase, without accents: "Jänner" matches "janner". */
const fold = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * How well `query` matches `text`: -1 for no match. Every character of the query must appear in
 * order. A match at the start of the text or of a word, and characters in a row, score higher.
 * @param {string} query
 * @param {string} text
 * @returns {number}
 */
export function matchScore(query, text) {
  const q = fold(query).replace(/\s+/g, "");
  const s = fold(text);
  if (q.length === 0) return 0;
  let score = 0;
  let at = 0;
  let previous = -2;
  for (const char of q) {
    const found = s.indexOf(char, at);
    if (found < 0) return -1;
    if (found === 0) score += 8;
    else if (/[\s/:.-]/.test(s[found - 1] ?? "")) score += 5;
    if (found === previous + 1) score += 3;
    score += 1;
    previous = found;
    at = found + 1;
  }
  // Shorter texts first among equal matches.
  return score - s.length / 100;
}

/**
 * The items that match `query`, best first; with an empty query all items in their order.
 * @template {{ label: string, keywords?: string }} T
 * @param {T[]} items
 * @param {string} query
 * @param {number} [limit]
 * @returns {T[]}
 */
export function filterItems(items, query, limit = 50) {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .map((item, index) => ({
      item,
      index,
      score: Math.max(
        matchScore(query, item.label),
        item.keywords ? matchScore(query, item.keywords) * 0.9 : -1,
      ),
    }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((x) => x.item);
}

/** Two-key shortcuts ("g t") must follow each other within this time. */
export const SEQUENCE_MS = 1500;

/**
 * Shortcut keys: one key ("?", "/") or a sequence of two ("g t"). `press` gets each key with its
 * time and answers the action of a completed shortcut, else null.
 * @param {Record<string, string>} bindings e.g. `{ "g t": "tournaments", "?": "help" }`
 */
export function shortcuts(bindings, sequenceMs = SEQUENCE_MS) {
  let pending = "";
  let pendingAt = 0;
  const prefixes = new Set(
    Object.keys(bindings)
      .filter((k) => k.includes(" "))
      .map((k) => k.split(" ")[0]),
  );
  return {
    /** @param {string} key @param {number} now @returns {string | null} */
    press(key, now) {
      if (pending && now - pendingAt <= sequenceMs) {
        const action = bindings[`${pending} ${key}`];
        pending = "";
        if (action) return action;
      }
      pending = "";
      if (bindings[key]) return bindings[key];
      if (prefixes.has(key)) {
        pending = key;
        pendingAt = now;
      }
      return null;
    },
  };
}

/**
 * True while a person types into a field: shortcuts other than Cmd/Ctrl+K stay off.
 * @param {{ tagName?: string, isContentEditable?: boolean, type?: string } | null | undefined} el
 */
export function isTyping(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(
    String(el.type ?? "text").toLowerCase(),
  );
}

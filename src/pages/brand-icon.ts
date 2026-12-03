/**
 * The 1:0 scoreboard mark as a standalone SVG for the browser tab. Same drawing as `BrandMark`
 * (brand.tsx), with fixed colours because a favicon has no style sheet: the board takes the club
 * colour, the digit cells the signal yellow, the digits the ink.
 */

/** The ink of the brand (--ink in app.css): the board without a club colour. */
export const MARK_INK = "#121a2c";
/** The signal yellow of the brand (--live in app.css). */
const MARK_LIVE = "#ffc21a";

/** The mark with `board` as the colour of the board, for example "#4169e1". */
export function markIcon(board: string): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    `<rect x="1" y="5" width="30" height="22" rx="4" fill="${board}"/>`,
    `<rect x="4" y="8.5" width="10" height="15" rx="2" fill="${MARK_LIVE}"/>`,
    `<rect x="18" y="8.5" width="10" height="15" rx="2" fill="${MARK_LIVE}"/>`,
    `<circle cx="16" cy="13" r="1.3" fill="${MARK_LIVE}"/>`,
    `<circle cx="16" cy="19" r="1.3" fill="${MARK_LIVE}"/>`,
    `<g fill="none" stroke="${MARK_INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">`,
    '<path d="M7.6 13.2 9.6 11.6V20.4"/>',
    '<rect x="20.6" y="11.6" width="4.8" height="8.8" rx="2.4"/>',
    "</g>",
    "</svg>",
    "",
  ].join("");
}

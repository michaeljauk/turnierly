/** Sizes in pixels that the screen must keep at the viewport it is measured in. */
export interface Limits {
  /** Smallest visible text. */
  text: number;
  /** Team names of the live and the next match. */
  matchName: number;
  /** Score of a live match. */
  liveScore: number;
  /** Team names in table and plan rows. */
  rowName: number;
  /** Height of a table or plan row. */
  row: number;
}

export interface Inspection {
  violations: string[];
  /** Live matches that are fully inside the window: scoreboard or plan row. */
  liveOnScreen: number;
  /** The tallest stretch without text, as a share of the window height. */
  emptyBand: number;
  /** Number of panels in the rotation (0 when the page does not rotate). */
  rotation: number;
  /** The panels on screen: "now", "tables" or "plan". */
  panels: string[];
}

export function inspectScreen(limits: Limits): Inspection;

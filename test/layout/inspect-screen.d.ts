/** Sizes in pixels that the screen must keep at the viewport it is measured in. */
export interface Limits {
  /** Smallest visible text. */
  text: number;
  /** Team names of the live and the next match. */
  matchName: number;
  /** Score of a live match. */
  liveScore: number;
  /** Team names in table and plan rows. The score of the ticker is at least this large. */
  rowName: number;
  /** Team names in the ticker. */
  tickerName: number;
  /** Height of a table or plan row. */
  row: number;
}

export interface Inspection {
  violations: string[];
  /** Ids of live matches that are not fully shown: in a lane, a plan row or the ticker. */
  liveMissing: string[];
  /** The tallest stretch without text, as a share of the window height. */
  emptyBand: number;
  /** Where it lies: top and bottom in pixels. */
  emptyBandAt: [number, number];
  /** The footer ticker on screen. */
  ticker: {
    items: number;
    /** Lines the items sit on. */
    rows: number;
    /** Fewest characters that show of a team name that ends in an ellipsis (Infinity if none does). */
    shortestCutName: number;
    /** The team names as drawn, with the whole name from their title. */
    names: { text: string; title: string }[];
  };
  /** Visible labels that name a field: ticker prefix, lane heading, match line, column head. */
  fieldLabels: number;
  /** Visible field labels inside a lane's match lines (its heading names the field). */
  laneLineFields: number;
  /** The most lines that one team name in a lane uses. */
  liveNameLines: number;
  /** Two panels are on screen next to each other. */
  sideBySide: boolean;
  /** Number of panels in the rotation (0 when the page does not rotate). */
  rotation: number;
  /** The panels on screen: "now", "tables" or "plan". */
  panels: string[];
}

/** A match that runs: its id, and its number in the plan rows. */
export interface LiveMatch {
  id: string;
  number: number;
}

export function inspectScreen(input: {
  limits: Limits;
  live: LiveMatch[];
  /** The page scrolls (a phone): a live match may sit below the window. */
  scrolls: boolean;
}): Inspection;

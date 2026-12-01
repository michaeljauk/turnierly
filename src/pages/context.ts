import type { Locale, Messages } from "../i18n";

/** What every page needs to render: locale, texts and the club colour of this request. */
export interface PageContext {
  locale: Locale;
  t: Messages["ui"];
  /** Fills `{slot}`s in a page text. */
  f: (template: string, values?: Record<string, string | number>) => string;
  /** Club colour as six hex digits, or null for the brand colour (see theme.ts). */
  primary: string | null;
  /**
   * The valid colour preview of this request (`primary=4169e1`), or "". Links inside the site
   * carry it, so a preview survives navigation.
   */
  preview: string;
}

/** The product name in every organiser tab, so a tab says which app it is. */
export const PRODUCT = "turnierwand";

/** "Hallencup U11 · turnierwand" for a tournament, "turnierwand" for a page without one. */
export function tabTitle(tournament?: string): string {
  return tournament ? `${tournament} · ${PRODUCT}` : PRODUCT;
}

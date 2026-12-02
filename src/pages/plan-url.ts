import type { Locale } from "../i18n";

/**
 * The public address of a tournament plan, absolute, from the public origin of the deployment. A phone that
 * scans the QR code of the TV page needs the whole address.
 */
export function planUrl(input: { origin: string; slug: string; locale: Locale }): string {
  const url = new URL(`/t/${encodeURIComponent(input.slug)}`, input.origin);
  if (input.locale !== "de") url.searchParams.set("lang", input.locale);
  return url.href;
}

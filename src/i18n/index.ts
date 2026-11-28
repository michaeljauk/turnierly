import { de } from "./de";
import { en, type Messages } from "./en";

export type { Messages };

/** The default locale comes first. German is the default. Add a locale here and in CATALOGS. */
export const LOCALES = ["de", "en"] as const;
export type Locale = (typeof LOCALES)[number];

const CATALOGS: Record<Locale, Messages> = { de, en };

export function isLocale(value: string | undefined): value is Locale {
  return (LOCALES as readonly string[]).includes(value ?? "");
}

export function messagesFor(locale: Locale): Messages {
  return CATALOGS[locale];
}

/** The page text of a locale as JSON for the browser. Built once per locale and isolate. */
const uiJson = new Map<Locale, string>();
export function uiCatalogJson(locale: Locale): string {
  let value = uiJson.get(locale);
  if (value === undefined) {
    value = JSON.stringify(CATALOGS[locale].ui);
    uiJson.set(locale, value);
  }
  return value;
}

/** Ordinal of a number: "1st" in English, "1." in German. The browser has the same rule. */
export function ordinal(locale: Locale, n: number): string {
  if (locale !== "en") return `${n}.`;
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** Fills `{name}` and `{name:ord}` slots of a page text. Unknown slots stay as they are. */
export function format(
  locale: Locale,
  template: string,
  values: Record<string, string | number> = {},
): string {
  return template.replace(/\{(\w+)(:ord)?\}/g, (slot, name: string, ord?: string) => {
    const value = values[name];
    if (value === undefined) return slot;
    return ord && typeof value === "number" ? ordinal(locale, value) : String(value);
  });
}

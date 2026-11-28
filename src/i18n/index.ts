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

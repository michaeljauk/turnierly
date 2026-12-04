import { describe, expect, it } from "vitest";
import { LOCALES, messagesFor } from "../src/i18n";

/** The server source as text, read by Vite at test time. */
const sources = import.meta.glob<string>(["../src/**/*.ts", "../src/**/*.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/**
 * Every error code the server can answer with: codes of `CommandError`, of `failure` in the
 * room, of `jsonError` in the routes and of literal `code: "..."` error bodies. Issue codes of
 * the validator are not error codes of an answer and stay out.
 */
function serverErrorCodes(): string[] {
  const patterns = [
    /new CommandError\(\s*"([A-Za-z]+)"/g,
    /failure\(\s*\d{3},\s*"([A-Za-z]+)"/g,
    /jsonError\(\s*c,\s*\d{3},\s*"([A-Za-z]+)"/g,
    /ok: false, code: "([A-Za-z]+)"/g,
  ];
  const codes = new Set<string>();
  for (const [path, text] of Object.entries(sources)) {
    if (path.includes("/core/")) continue;
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) codes.add(match[1] as string);
    }
  }
  return [...codes].sort();
}

describe("i18n", () => {
  it("has the same keys in every catalog", () => {
    const keys = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v).map((s) => `${k}.${s}`) : [k],
      );
    const base = keys(messagesFor("de")).sort();
    for (const locale of LOCALES) expect(keys(messagesFor(locale)).sort()).toEqual(base);
  });

  it("has a text for every error code the server sends, in every language", () => {
    const codes = serverErrorCodes();
    // The extraction must find the codes; an empty list would pass anything.
    expect(codes.length).toBeGreaterThan(30);
    for (const known of ["versionConflict", "unknownMatch", "crossSite", "notFound", "internal"]) {
      expect(codes).toContain(known);
    }
    for (const locale of LOCALES) {
      const errors = messagesFor(locale).ui.errors as Record<string, string>;
      expect({ locale, missing: codes.filter((code) => !(code in errors)) }).toEqual({
        locale,
        missing: [],
      });
    }
  });

  describe("count words", () => {
    const PLURALS =
      "Spiele|Spielen|Teams|Gruppen|Eingaben|Felder|Tische|Plätze|matches|teams|groups|entries|fields|tables|courts";
    const COUNTED_PLURAL = new RegExp(
      `\\{(?:n|teams|groups|total|count)\\} (?:${PLURALS}|\\{nouns\\})(?![\\wäöü])`,
    );
    const ONE_PLURAL = new RegExp(`\\b1 (?:${PLURALS}|\\{nouns\\})(?![\\wäöü])`);

    /** Every message with its key path and the object that holds it. */
    function messagesOf(
      node: Record<string, unknown>,
      path: string[] = [],
    ): { path: string; key: string; text: string; siblings: Record<string, unknown> }[] {
      return Object.entries(node).flatMap(([key, value]) => {
        if (typeof value === "string") {
          return [{ path: [...path, key].join("."), key, text: value, siblings: node }];
        }
        return typeof value === "object" && value !== null
          ? messagesOf(value as Record<string, unknown>, [...path, key])
          : [];
      });
    }

    it("gives every plural count message a singular variant for one", () => {
      for (const locale of LOCALES) {
        const withoutOne = messagesOf(messagesFor(locale))
          .filter(({ text }) => COUNTED_PLURAL.test(text))
          .filter(({ key, siblings }) => typeof siblings[`${key}One`] !== "string")
          .map(({ path }) => path);
        expect({ locale, withoutOne }).toEqual({ locale, withoutOne: [] });
      }
    });

    it("names no plural noun after the number 1 in any message", () => {
      for (const locale of LOCALES) {
        const plural = messagesOf(messagesFor(locale))
          .filter(({ text }) => ONE_PLURAL.test(text))
          .map(({ path }) => path);
        expect({ locale, plural }).toEqual({ locale, plural: [] });
      }
    });

    it("finds a plural noun or the plural word of a playing area after a count", () => {
      for (const text of [
        "{n} Tische",
        "{count} {nouns}",
        "{n} Plätze",
        "{n} courts",
        "{n} Eingaben",
        "{n} entries",
      ]) {
        expect(COUNTED_PLURAL.test(text), text).toBe(true);
      }
      expect(ONE_PLURAL.test("1 Plätze")).toBe(true);
      expect(ONE_PLURAL.test("1 Eingaben wartet")).toBe(true);
      expect(ONE_PLURAL.test("1 entries")).toBe(true);
      expect(ONE_PLURAL.test("Platz 1")).toBe(false);
    });
  });

  describe("words for a playing area", () => {
    /** Every text with the key path, outside the noun table itself. */
    const texts = (locale: (typeof LOCALES)[number]) =>
      Object.entries(flatten(messagesFor(locale).ui)).filter(
        ([path]) => !path.startsWith("fieldNouns."),
      );
    function flatten(node: object, prefix = ""): Record<string, string> {
      return Object.fromEntries(
        Object.entries(node).flatMap(([key, value]) =>
          typeof value === "string"
            ? [[`${prefix}${key}`, value]]
            : typeof value === "object" && value !== null
              ? Object.entries(flatten(value, `${prefix}${key}.`))
              : [],
        ),
      );
    }

    // An article before a compound ("eine {noun}-Nummer") belongs to its last part and stays.
    it("puts no gendered German article before the word, so Feld, Tisch and Platz all read right", () => {
      const ARTICLE =
        /\b(?:der|die|das|den|dem|des|ein|eine|einen|einem|eines|kein|keine|keinen|keinem|dies(?:e|er|es|en|em)|jede[nrsm]?)\s+\{(?:noun|field)\}(?!-)/i;
      // The check finds an article where it is: an empty result must not pass by accident.
      expect(ARTICLE.test("einen Link für jedes {noun}")).toBe(true);
      expect(ARTICLE.test("das {field} ist belegt")).toBe(true);
      const gendered = texts("de")
        .filter(([, text]) => ARTICLE.test(text))
        .map(([path]) => path);
      expect(gendered).toEqual([]);
    });

    it("names a playing area in German only through the noun table", () => {
      // "Prüfe die Felder" of a refused request means the inputs of a form.
      const named = texts("de")
        .filter(
          ([path, text]) =>
            /\b(?:Feld|Felder|Tisch|Tische)\b/.test(text) && path !== "errors.badRequest",
        )
        .map(([path]) => path);
      expect(named).toEqual([]);
    });
  });
});

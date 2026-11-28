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
});

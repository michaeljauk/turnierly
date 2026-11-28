import { describe, expect, it } from "vitest";
import { LOCALES, messagesFor } from "../src/i18n";

describe("i18n", () => {
  it("has the same keys in every catalog", () => {
    const keys = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v).map((s) => `${k}.${s}`) : [k],
      );
    const base = keys(messagesFor("de")).sort();
    for (const locale of LOCALES) expect(keys(messagesFor(locale)).sort()).toEqual(base);
  });
});

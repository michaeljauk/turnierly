import { describe, expect, it } from "vitest";
import { messagesFor } from "../src/i18n";

/**
 * Every error text says what happened and what to do. For a state that a volunteer cannot fix,
 * the step is to ask the organisers. This check runs in warn mode: it prints the texts without
 * a step and fails only when the catalog is empty, so a new text is flagged before the check
 * is made strict.
 */
const STEP = {
  de: /(?<!\p{L})(?:prüfe|lade|versuch|wähle|frag|starte|korrigiere|trage|gib|melde|bitte|lege|ändere|ordne|kürze|öffne|warte|speichere|erstelle|setze|entferne|verteile|lass|nimm|nutze|lies|tippe|schließe|bestätige|aktualisiere|wiederhole)(?!\p{L})|turnierleitung/iu,
  en: /\b(check|reload|try|choose|ask|start|correct|enter|sign|add|change|order|shorten|open|wait|save|create|set|remove|assign|keep|use|read|tap|close|move|go|look|begin|send|confirm|refresh|repeat|fix|make|put|take|select|pick)\b|organisers/i,
} as const;

/** The texts of the team list that refuse an input; they are shown as errors too. */
const TEAM_PROBLEMS = ["nameRequired", "duplicate", "duplicates"] as const;

const errorTexts = (locale: "de" | "en") => {
  const { errors, teams } = messagesFor(locale).ui;
  return [
    ...Object.entries(errors),
    ...TEAM_PROBLEMS.map((key) => [`teams.${key}`, teams[key]] as const),
  ];
};

const withoutStep = (locale: "de" | "en") =>
  errorTexts(locale).filter(([, text]) => !STEP[locale].test(text));

describe("error texts", () => {
  it.each(["de", "en"] as const)("name a next step in %s (warn mode)", (locale) => {
    const missing = withoutStep(locale);
    if (missing.length > 0) {
      console.warn(
        `error texts without a next step (${locale}):\n${missing.map(([k, v]) => `  ${k}: ${v}`).join("\n")}`,
      );
    }
    expect(errorTexts(locale).length).toBeGreaterThan(TEAM_PROBLEMS.length);
  });
});

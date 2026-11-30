import type { Direction } from "../pages/theme";
import type { Messages } from "./en";

/**
 * The voice of a brand direction: page texts that a direction words differently. The catalogs
 * (`de.ts`, `en.ts`) hold the voice of the default direction "b"; a direction lists only the
 * texts it changes. Plain strings only, like `ui` itself.
 */
type Patch<T> = { [K in keyof T]?: T[K] extends string ? string : Patch<T[K]> };
export type UiPatch = Patch<Messages["ui"]>;

export const VOICES: Record<Direction, { de: UiPatch; en: UiPatch }> = {
  // "Anzeigetafel": the hall announcer. Short, active, football words.
  a: {
    de: {
      home: {
        headline: "Anpfiff, Tor, Tabelle. Live an der Wand.",
        intro:
          "Spielplan bauen, Tore am Handy eintragen, die Tabelle sofort auf dem Hallen-Fernseher.",
      },
      auth: { loginIntro: "Veranstalter melden sich mit ihrem Passkey an. Kein Passwort." },
      plan: {
        liveNow: "Läuft gerade",
        next: "Gleich dran",
        results: "Abgepfiffen",
        noLive: "Gerade ist Pause.",
        noNext: "Kein Spiel mehr offen.",
        qrTitle: "Plan aufs Handy",
      },
      helper: {
        title: "Tore eintragen",
        intro: "Tor? Auf +1 tippen. Jedes Tor zählt genau einmal, auch wenn zwei Helfer tippen.",
        start: "Anpfiff",
        finish: "Abpfiff",
        running: "Läuft",
        upcoming: "Gleich dran",
        done: "Abgepfiffen",
      },
    },
    en: {
      home: {
        headline: "Kick-off, goal, table. Live on the wall.",
        intro: "Build the schedule, enter goals on a phone, show the table on the hall TV at once.",
      },
      auth: { loginIntro: "Organisers sign in with their passkey. No password." },
      plan: {
        liveNow: "On the pitch",
        next: "Up next",
        results: "Full time",
        noLive: "Break. No match on right now.",
        noNext: "No match left to play.",
        qrTitle: "Plan on your phone",
      },
      helper: {
        title: "Enter goals",
        intro: "Goal? Tap +1. Every goal counts once, even with two helpers.",
        start: "Kick off",
        finish: "Full time",
        running: "On the pitch",
        upcoming: "Up next",
        done: "Full time",
      },
    },
  },
  // "Pinnwand": the catalogs as they are. Calm, explaining, full sentences.
  b: { de: {}, en: {} },
  // "Flutlicht": the TV broadcast. Terse nouns, the number first.
  c: {
    de: {
      home: {
        headline: "Hallenturniere live. Groß genug für die Tribüne.",
        intro:
          "Spielplan, Live-Ergebnisse und Tabellen auf jedem Handy und auf dem Hallen-Fernseher.",
      },
      auth: { loginIntro: "Anmeldung mit Passkey." },
      plan: {
        liveNow: "Live",
        next: "Nächste Spiele",
        results: "Endstände",
        noLive: "Kein Spiel live.",
        noNext: "Keine Spiele offen.",
        noResults: "Noch kein Endstand.",
        qrTitle: "Live am Handy",
      },
      helper: {
        title: "Live-Erfassung",
        intro: "Tore mit +1 erfassen. Doppelte Eingaben von zwei Helfern zählen einmal.",
        start: "Spiel starten",
        finish: "Spiel beenden",
        running: "Live",
        upcoming: "Nächste Spiele",
        done: "Endstände",
      },
    },
    en: {
      home: {
        headline: "Indoor tournaments, live. Big enough for the stands.",
        intro: "Schedule, live scores and tables on every phone and on the hall TV.",
      },
      auth: { loginIntro: "Sign in with a passkey." },
      plan: {
        liveNow: "Live",
        next: "Next matches",
        results: "Final scores",
        noLive: "No match live.",
        noNext: "No matches left.",
        noResults: "No final score yet.",
        qrTitle: "Live on your phone",
      },
      helper: {
        title: "Live scoring",
        intro: "Record goals with +1. Duplicate taps from two helpers count once.",
        start: "Start match",
        finish: "End match",
        running: "Live",
        upcoming: "Next matches",
        done: "Final scores",
      },
    },
  },
};

/** `base` with the strings of `patch` put in. Returns new objects; `base` stays unchanged. */
export function applyVoice<T extends object>(base: T, patch: Patch<T> | undefined): T {
  if (!patch || Object.keys(patch).length === 0) return base;
  const source = base as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { ...source };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue;
    out[key] =
      typeof value === "string" ? value : applyVoice(source[key] as object, value as Patch<object>);
  }
  return out as unknown as T;
}

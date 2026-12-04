// Types of activity.js for the tests and the organiser page.
import type { AuditSentenceKey } from "../../src/room/audit";

export interface ActivityView {
  matchNumber: (matchId: string) => number | null;
  sideName: (matchId: string, side: "home" | "away") => string | null;
  linkLabel: (linkId: string) => string | null;
  /** What the tournament calls its fields, inside a sentence ("Tische"). */
  nouns: () => string;
}

export interface AuditEntry {
  actor: { kind: "admin" } | { kind: "helper"; linkId: string };
  type: string;
  subject: string | null;
  command: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface ActivityTexts {
  organiser: string;
  helper: string;
  helperUnnamed: string;
  line: string;
  now: string;
  penaltiesCleared: string;
  unknown: string;
  sentences: Record<AuditSentenceKey, string>;
}

export function sentenceKey(entry: AuditEntry): AuditSentenceKey;
export function activityLine(options: {
  entry: AuditEntry;
  view: ActivityView;
  audit: ActivityTexts;
  fmt: (template: string, values: Record<string, string | number>) => string;
}): string;

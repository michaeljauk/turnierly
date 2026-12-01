import type { Command } from "./commands";

/**
 * What the activity list says about an entry. Every command is one key, so a new command makes
 * the typecheck ask for its sentence in every catalog. Three commands read differently by their
 * content and have one key per reading instead: a goal that is taken back, and the two states
 * that a visibility change leads to. `create` is the entry of the tournament itself.
 */
export type AuditSentenceKey =
  | "create"
  | Exclude<Command["type"], "setVisibility">
  | "goalTaken"
  | "published"
  | "unpublished";

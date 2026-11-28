// Types of policy.js for the tests. Not used by the pages.
export function safeNextPath(next: string | null | undefined, origin: string): string | null;
export function queueOutcome(
  status: number,
  code: string | undefined,
): "sent" | "retry" | "linkGone" | "refused";
export function retryDelay(attempt: number, random?: number): number;
export const MAX_SERVER_TRIES: number;
export function countsAsServerError(status: number, code: string | undefined): boolean;
export function nextSendable(queue: { command: { matchId?: string }; stuck?: boolean }[]): number;
export const MAX_AFTER: number;
export function earlierEntries(
  queue: { clientId: string; command: { matchId?: string } }[],
  matchId: string,
): string[];
export function queueEntry<C extends { matchId?: string }>(
  queue: { clientId: string; command: { matchId?: string } }[],
  clientId: string,
  command: C,
  discarded?: Record<string, string[]>,
): { clientId: string; command: C; after: string[] };
export const MAX_OWN_ENTRIES: number;
export const UNDONE_KEY: string;
export function rememberEntry(
  entries: Record<string, number[]>,
  matchId: string,
  version: number,
): Record<string, number[]>;
export function forgetEntry(
  entries: Record<string, number[]>,
  matchId: string,
  undid?: number,
): Record<string, number[]>;
export function outgoing<C extends { type: string; matchId?: string; entryVersion?: number }>(
  command: C,
  entries: Record<string, number[]>,
): C;
export function recordAnswer(
  entries: Record<string, number[]>,
  command: { type: string; matchId?: string },
  body: {
    changed?: boolean;
    version?: number;
    data?: { duplicate?: boolean; version?: number; undid?: number } | null;
  },
): Record<string, number[]>;
export const MAX_CLIENT_IDS: number;
export function recordClientId(
  ids: Record<string, string>,
  clientId: string,
  command: { type: string },
  body: {
    changed?: boolean;
    version?: number;
    data?: { duplicate?: boolean; version?: number; undid?: number } | null;
  },
): Record<string, string>;
export function discardEntry(
  entries: Record<string, number[]>,
  discarded: Record<string, string[]>,
  ids: Record<string, string>,
  entry: { clientId: string; command: { type: string; matchId?: string } },
): { entries: Record<string, number[]>; discarded: Record<string, string[]> };
export function noteDiscarded(
  discarded: Record<string, string[]>,
  entry: { clientId: string; command: { matchId?: string } },
): Record<string, string[]>;
export function canUndo(
  entries: Record<string, number[]>,
  queue: { command: { type: string; matchId?: string } }[],
  matchId: string,
): boolean;
export function requestBody<C extends object>(
  entry: { clientId: string; after?: string[] },
  command: C,
): C & { clientId: string; after?: string[] };
export function pendingEntries<E extends { command: { matchId?: string }; stuck?: boolean }>(
  queue: E[],
): E[];

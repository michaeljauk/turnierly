// Types of net.js for the tests. Not used by the pages.
export const COMMAND_TIMEOUT_MS: number;
export function requestJson(
  path: string,
  body?: unknown,
  method?: string,
  options?: { timeoutMs?: number; fetch?: typeof fetch },
): Promise<{ status: number; body: any }>;
export function heartbeat(options: {
  send: () => void;
  onTimeout: () => void;
  pingMs: number;
  pongMs: number;
}): { alive: () => void; stop: () => void };

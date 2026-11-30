// Types of nav-core.js for the tests. Not used by the pages.
export const PREFETCH_TTL_MS: number;
export const PREFETCH_MAX: number;
export function navTarget(href: string, current: URL): URL | null;
export function navEnabled(build: string): boolean;
export const WRITE_EVENT: string;
export function pageKey(url: string | URL): string;
export class PrefetchCache<T> {
  constructor(ttl?: number, max?: number);
  ttl: number;
  max: number;
  get(key: string, now: number): T | undefined;
  set(key: string, value: T, now: number): void;
  delete(key: string): void;
  clear(): void;
}
export function moduleUrl(src: string, runs: number): string;

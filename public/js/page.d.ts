export function onLeave(fn: () => void): void;
export function leave(): void;
export function pageLife(hook?: (fn: () => void) => void): { readonly alive: boolean };
export function whileAlive<A extends unknown[], R>(
  life: { readonly alive: boolean },
  request: (...args: A) => Promise<R>,
): (...args: A) => Promise<R>;

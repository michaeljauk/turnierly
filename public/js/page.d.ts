export function onLeave(fn: () => void): void;
export function leave(): void;
export function pageLife(hook?: (fn: () => void) => void): { readonly alive: boolean };

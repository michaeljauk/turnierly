// Types of vitals-core.js for the tests. Not used by the pages.
export const MAX_VALUES: number;
export const PUBLIC_SAMPLE_RATE: number;
export function sampleRate(route: string): number;
export function targetName(el: unknown, depth?: number): string;
export function inpOf(
  entries: { interactionId: number; duration: number; target?: string; name?: string }[],
): { value: number; target: string } | null;
export function clsOf(
  shifts: { value: number; startTime: number; hadRecentInput?: boolean; target?: string }[],
): { value: number; target: string };
export function beaconBody(
  samples: { route: string; metric: string; value: number; target?: string }[],
): string;

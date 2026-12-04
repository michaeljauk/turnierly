// Types of overdue.js for the tests.

export const SOFT_OVER_MINUTES: 5;
export const CLEAR_OVER_MINUTES: 10;

export function overdue(input: {
  match: { status: string; stageId: string; startedAt?: string | null };
  stages: readonly { id: string; matchMinutes: number }[];
  now: string | null;
}): { level: "soft" | "clear"; minutes: number } | null;

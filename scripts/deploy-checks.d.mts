// Types of deploy-checks.mjs for the tests.
export function parseJsonc(text: string): unknown;
export function configFormatProblem(path: string): string | null;
export const ASSETS_BINDING: string;
export function configProblems(config: unknown, env?: string): string[];
export function assetVersion(files: { path: string; bytes: Uint8Array }[]): Promise<string>;

// Types of overview.js for the tests. The DOM type of the result comes from the caller.

type Navigation = { goTo: (...args: never[]) => unknown };

export function renderOverview(snap: unknown, nav: Navigation, now: string | null): unknown;
export function overviewBack(step: string, nav: Navigation): unknown;

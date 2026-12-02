// Types of tv-hall.js for the tests. Not used by the pages.
export function createHall(view: {
  plan: { render: (snapshot: object, force: boolean) => void };
  scrolls: () => boolean;
}): { render: (snapshot: object, options?: { skipIfUnchanged?: boolean }) => void };

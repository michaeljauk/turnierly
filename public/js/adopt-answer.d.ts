// Types of adopt-answer.js for the tests. Not used by the pages.
export function adoptAnswer<Snap extends { version: number }>(
  snap: Snap,
  answer: { version: number },
): { snap: Snap; reload: boolean };

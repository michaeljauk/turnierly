// Optimistic result entry on the helper page, without DOM access so tests can import it. The page
// shows an entry at once: the score counts the goals and the penalties that wait in the queue
// (`pendingEntries` in policy.js). Two rules keep that picture right:
//
// - While a command of this page is on its way, a live snapshot may already hold its entry while
//   the queue still holds it too: the goal would count twice for a moment. `snapshotGate` keeps
//   such snapshots until the answer is in, then the page shows the newest one.
// - When the room refuses an entry, it leaves the queue and the score falls back to the stored
//   one; `rollsBack` says whether the shown score changed, so the notice can say so.

const newer = (a, b) => {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.version > a.version ? b : a;
};

/**
 * Holds live snapshots while commands of this page are on their way.
 * @returns {{ begin: () => void, offer: (snapshot: any) => any, end: (answer?: any) => any }}
 */
export function snapshotGate() {
  let inFlight = 0;
  /** @type {any} */
  let held = null;
  return {
    /** A command leaves. */
    begin() {
      inFlight += 1;
    },
    /** A live snapshot: the one to show now, or null while a command is on its way (kept). */
    offer(snapshot) {
      if (inFlight === 0) return snapshot;
      held = newer(held, snapshot);
      return null;
    },
    /**
     * The command got its answer, or none. Answers the newest of the kept snapshot and `answer`
     * (the snapshot in the command answer, if any), or null. The page shows it if it is newer
     * than what it shows.
     */
    end(answer) {
      inFlight = Math.max(0, inFlight - 1);
      const best = newer(held, answer ?? null);
      if (inFlight === 0) held = null;
      return best;
    },
  };
}

/**
 * The snapshot to show: `next` if it is at least as new as `current`, else `current`. Live
 * socket and command answers travel on separate connections, so an older one can come last.
 * @template {{ version: number }} T
 * @param {T | null | undefined} current
 * @param {T | null | undefined} next
 */
export const laterSnapshot = (current, next) =>
  next && next.version >= (current?.version ?? -1) ? next : current;

/** Commands whose queued entry the page counts into the shown score or penalties. */
const SHOWN = new Set(["goal", "setPenalties"]);

/**
 * True if a refused entry was part of the shown result: the page then says that the score went
 * back to the stored one.
 * @param {{ type: string }} command
 */
export const rollsBack = (command) => SHOWN.has(command.type);

/**
 * The penalties the page shows for a match: those of the newest queued `setPenalties` entry of
 * the match, else the stored ones.
 * @param {{ id: string, penalties: { home: number, away: number } | null }} match
 * @param {{ command: { type: string, matchId: string, penalties?: { home: number, away: number } | null } }[]} pending
 */
export function shownPenalties(match, pending) {
  let shown = match.penalties ?? null;
  for (const { command } of pending) {
    if (command.type === "setPenalties" && command.matchId === match.id) {
      shown = command.penalties ?? null;
    }
  }
  return shown;
}

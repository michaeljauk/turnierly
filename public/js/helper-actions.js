// What the buttons of the helper page do, without the page: every effect comes in through `deps`,
// so a test runs the same actions. A goal shows at once and a toast offers to take it back; the
// link under the score takes back the newest own entry; Abpfiff asks with the full result.
// Refusals show as a toast too: it sits near the thumb, where the helper tapped.

import { countPenalty, finishQueued, finishStep, penaltyEntry } from "./penalty-entry.js";
import { newestOwnEntry, takeBack } from "./own-entries.js";
import { addEntry } from "./policy.js";

/**
 * @typedef {import("./own-entries.js").State} State
 * @typedef {import("./own-entries.js").Entry} Entry
 * @typedef {import("./own-entries.js").Command} Command
 * @typedef {import("./own-entries.js").OwnEntry} OwnEntry
 * @typedef {import("./own-entries.js").KnownCommands} KnownCommands
 * @typedef {import("./penalty-entry.js").Score} Score
 * @typedef {import("./penalty-entry.js").PenaltyMatch} PenaltyMatch
 * @typedef {import("./penalty-entry.js").Shown} Shown
 * @typedef {{
 *   entered: (command: Command) => string,
 *   undone: (command: Command | null) => string,
 *   undo: string,
 *   notNewest: string,
 *   penaltiesLevel: string,
 *   finishQuestion: (match: PenaltyMatch, shown: Shown, penalties: Score | null) => string,
 * }} ActionTexts
 * @typedef {{
 *   load: () => State,
 *   save: (before: State, after: State) => void,
 *   known: () => KnownCommands,
 *   drafts: { load: () => Record<string, Score>, save: (drafts: Record<string, Score>) => void },
 *   newClientId: () => string,
 *   changed: () => void,
 *   toast: (toast: { text: string, action?: { label: string, run: () => void } }) => void,
 *   ask: (question: string) => boolean,
 *   texts: ActionTexts,
 * }} ActionDeps
 */

/** @param {ActionDeps} deps */
export function createHelperActions(deps) {
  const { load, save, known, drafts, newClientId, changed, toast, ask, texts } = deps;
  /** Matches whose Abpfiff was tapped at a level score: the shoot-out entry shows. */
  const fullTime = new Set();

  /**
   * What the shoot-out rules (`penalty-entry.js`) need to know about the match on this phone.
   *
   * @param {PenaltyMatch} match
   * @param {Shown} shown
   */
  const entryInput = (match, shown) => ({
    match,
    shown,
    draft: drafts.load()[match.id] ?? null,
    fullTime: fullTime.has(match.id),
    finishQueued: finishQueued(load().queue, match.id),
  });

  /**
   * Queues the commands in order. An undo that the Undo gate refuses is not queued.
   *
   * @param {Command[]} commands
   * @returns {Entry[]} the queued entries
   */
  function enqueue(commands) {
    const before = load();
    let state = before;
    for (const command of commands) state = addEntry(state, newClientId(), command) ?? state;
    save(before, state);
    changed();
    return state.queue.slice(before.queue.length);
  }

  /**
   * True when `target` may be taken back now. While an Abpfiff of the match waits in the queue,
   * the result does not change: only the Abpfiff itself can be taken back.
   *
   * @param {string} matchId
   * @param {Pick<OwnEntry, "command">} target
   */
  const canTakeBack = (matchId, target) =>
    target.command?.type === "finishMatch" || !finishQueued(load().queue, matchId);

  /**
   * Takes back `target`, the entry a toast or the link named, and says what it took back.
   *
   * @param {string} matchId
   * @param {Pick<OwnEntry, "clientId" | "version" | "command">} target
   */
  function takeBackEntry(matchId, target) {
    if (!canTakeBack(matchId, target)) return;
    const before = load();
    const result = takeBack(before, { matchId, target, known: known(), clientId: newClientId() });
    if (result.outcome === "notNewest") {
      toast({ text: texts.notNewest });
      changed();
      return;
    }
    save(before, result.state);
    changed();
    toast({ text: texts.undone(target.command) });
  }

  return {
    /** @param {Command} command */
    enqueue: (command) => void enqueue([command]),

    /**
     * +1 or -1 for one side. The toast names the goal and offers to take back exactly this entry.
     * While an Abpfiff of the match waits in the queue, the result is what the queue sends and
     * does not change.
     *
     * @param {{ matchId: string, side: "home" | "away", delta: 1 | -1 }} goal
     */
    goal({ matchId, side, delta }) {
      if (finishQueued(load().queue, matchId)) return;
      const [entry] = enqueue([{ type: "goal", matchId, side, delta }]);
      if (!entry) return;
      const target = { clientId: entry.clientId, version: null, command: entry.command };
      toast({
        text: texts.entered(entry.command),
        action: { label: texts.undo, run: () => takeBackEntry(matchId, target) },
      });
    },

    /**
     * The newest own entry of the match, for the link under the score, or null.
     *
     * @param {string} matchId
     */
    lastEntry: (matchId) => newestOwnEntry(load(), matchId, known()),

    /**
     * "Letzten Eintrag zurücknehmen": the entry the link named, if it is still the newest.
     *
     * @param {string} matchId
     * @param {OwnEntry} entry
     */
    undoEntry: (matchId, entry) => takeBackEntry(matchId, entry),

    canTakeBack,

    /**
     * True while an Abpfiff of the match waits in the queue: the card offers no second one.
     *
     * @param {string} matchId
     */
    finishing: (matchId) => finishQueued(load().queue, matchId),

    /**
     * The counts the shoot-out entry of the match shows (`penaltyEntry`), or null for none.
     *
     * @param {PenaltyMatch} match
     * @param {Shown} shown
     */
    penaltyCounts: (match, shown) => penaltyEntry(entryInput(match, shown)),

    /**
     * +1 or -1 in the shoot-out. The counts stay on the phone until Abpfiff. While an Abpfiff of
     * the match waits in the queue, the counts are what the queue sends and do not change.
     *
     * @param {{ matchId: string, counts: Score, side: "home" | "away", delta: 1 | -1 }} tap
     */
    countPenalty({ matchId, counts, side, delta }) {
      if (finishQueued(load().queue, matchId)) return;
      drafts.save({ ...drafts.load(), [matchId]: countPenalty(counts, side, delta) });
      changed();
    },

    /**
     * Abpfiff (`finishStep`): opens the shoot-out entry, refuses a level shoot-out, or asks with
     * the full result and sends the shoot-out and the end of the match. After the confirmed
     * Abpfiff the phone drops its counts: the queue holds them now.
     *
     * @param {{ match: PenaltyMatch, shown: Shown, version: number }} input
     */
    finish({ match, shown, version }) {
      const step = finishStep({ ...entryInput(match, shown), version });
      if (step.kind === "queued") return;
      if (step.kind === "openPenalties") {
        fullTime.add(match.id);
        changed();
        return;
      }
      if (step.kind === "refuse") {
        toast({ text: texts.penaltiesLevel });
        return;
      }
      if (!ask(texts.finishQuestion(match, shown, step.penalties))) return;
      const { [match.id]: _sent, ...kept } = drafts.load();
      drafts.save(kept);
      fullTime.delete(match.id);
      enqueue(step.commands);
    },

    /**
     * Drops the shoot-out counts and the full-time mark of matches that no longer run.
     *
     * @param {string[]} live ids of the live matches
     */
    forgetEnded(live) {
      const stored = drafts.load();
      const kept = Object.fromEntries(Object.entries(stored).filter(([id]) => live.includes(id)));
      if (Object.keys(kept).length !== Object.keys(stored).length) drafts.save(kept);
      for (const id of fullTime) if (!live.includes(id)) fullTime.delete(id);
    },
  };
}

// The rename of one team on the organiser page, without the page: every effect comes in through
// `deps`, so a test can run it. A rename shows at once. When the room refuses it, the page shows
// what the room holds, never the names from before the rename.
// An undo carries the version that the rename returned, so a later rename of the same team by
// someone else makes the undo a conflict instead of overwriting it.

/**
 * @typedef {{ id: string, name: string, shortName?: string }} Team
 * @typedef {{ quiet: true, reload: false, expectedVersion?: number }} WriteOptions The change is
 *   shown already, so the write is quiet and keeps the view.
 * @typedef {{
 *   write: (command: object, options: WriteOptions) => Promise<{ version: number } | null>,
 *   showTeam: (team: Team) => void,
 *   storedTeam: (teamId: string) => Promise<Team | undefined>,
 *   toast: (toast: { text: string, action?: { label: string, run: () => void } }) => void,
 *   texts: { renamed: (before: Team, after: Team) => string, undo: string, undone: string },
 * }} RenamerDeps
 */

/** @param {RenamerDeps} deps */
export function createRenamer({ write, showTeam, storedTeam, toast, texts }) {
  /**
   * Renames a team in one request. With `undoable`, a toast offers to take it back; the undo is
   * the same request with the old names and the version of the rename.
   *
   * @param {{ before: Team, after: Team, undoable: boolean, expectedVersion?: number }} change
   */
  async function rename({ before, after, undoable, expectedVersion }) {
    showTeam(after);
    const answer = await write(
      {
        type: "renameTeam",
        teamId: after.id,
        name: after.name,
        shortName: after.shortName ?? null,
      },
      expectedVersion === undefined
        ? { quiet: true, reload: false }
        : { quiet: true, reload: false, expectedVersion },
    );
    if (!answer) {
      // Refused or not sent: show what the room holds now. `before` only if the team is gone.
      showTeam((await storedTeam(after.id)) ?? before);
      return;
    }
    if (!undoable) {
      toast({ text: texts.undone });
      return;
    }
    toast({
      text: texts.renamed(before, after),
      action: {
        label: texts.undo,
        run: () =>
          void rename({
            before: after,
            after: before,
            undoable: false,
            expectedVersion: answer.version,
          }),
      },
    });
  }
  return rename;
}

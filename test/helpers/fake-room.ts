import { createReload, takeNewerSnapshot } from "../../public/js/adopt-answer.js";
import { createSender } from "../../public/js/command-sender.js";
import { createRenamer, type Team } from "../../public/js/team-rename.js";

/**
 * A room and an organiser page with the network between them in the test's hands. The room
 * commits a request when the test says so; the answer to the page and the live updates of the
 * socket travel separately, so a test can put them in any order. The page uses the real sender,
 * renamer, reload and snapshot rules of the organiser page.
 */

export interface Snapshot {
  version: number;
  state: { teams: Team[] };
}

interface Reply {
  status: number;
  body: { version: number; code?: string } | null;
}

interface Request {
  command: Record<string, unknown>;
  answer: (reply: Reply) => void;
}

export class FakeRoom {
  version = 5;
  teams: Team[];
  /** Live updates the socket has not delivered yet. */
  readonly frames: Snapshot[] = [];
  /** Answers the network has not delivered yet. */
  readonly answers: (() => void)[] = [];
  private readonly requests: Request[] = [];
  private readonly renamedAt = new Map<string, number>();

  constructor(teams: Team[]) {
    this.teams = teams;
  }

  /** True when no request or answer is on its way, so the page shows no unconfirmed change. */
  get idle(): boolean {
    return this.requests.length === 0 && this.answers.length === 0;
  }

  snapshot(): Snapshot {
    return { version: this.version, state: { teams: structuredClone(this.teams) } };
  }

  /** The request reaches the room but is not committed yet. */
  receive(command: Record<string, unknown>): Promise<Reply> {
    return new Promise((answer) => this.requests.push({ command, answer }));
  }

  /** The room commits the oldest request, or refuses it as a stale rename of that team. */
  process(): void {
    const request = this.requests.shift();
    if (!request) throw new Error("no request to process");
    const { teamId, name, expectedVersion } = request.command as {
      teamId: string;
      name: string;
      expectedVersion: number;
    };
    const changedSince = (this.renamedAt.get(teamId) ?? 0) > expectedVersion;
    const reply: Reply = changedSince
      ? { status: 409, body: { version: this.version, code: "versionConflict" } }
      : this.commitRename(teamId, name);
    this.answers.push(() => request.answer(reply));
  }

  /** Another organiser renames a team, with the current version. */
  renameByOther(teamId: string, name: string): void {
    this.commitRename(teamId, name);
  }

  /** A helper stores a goal: the version moves, no name changes. */
  goal(): void {
    this.version += 1;
    this.frames.push(this.snapshot());
  }

  private commitRename(teamId: string, name: string): Reply {
    this.teams = this.teams.map((team) => (team.id === teamId ? { ...team, name } : team));
    this.version += 1;
    this.renamedAt.set(teamId, this.version);
    this.frames.push(this.snapshot());
    return { status: 200, body: { version: this.version } };
  }
}

interface Toast {
  text: string;
  action?: { label: string; run: () => void };
}

export class OrganiserPage {
  snap: Snapshot;
  /** What the rows of the team list show. */
  rows = new Map<string, string>();
  /** Every name that a team row was told to show, in order. */
  readonly shown: string[] = [];
  readonly toasts: Toast[] = [];
  /** Reads of the room state that the network has not delivered yet. */
  readonly reads: (() => void)[] = [];
  /** When true, a read waits in `reads` until the test releases it. */
  holdReads = false;
  readonly reload: () => Promise<void>;
  readonly rename;
  private readonly room: FakeRoom;

  constructor(room: FakeRoom) {
    this.room = room;
    this.snap = room.snapshot();
    this.draw();
    this.reload = createReload({
      read: () => this.readState(),
      getSnap: () => this.snap,
      setSnap: (next) => {
        this.snap = next;
      },
      onUnauthorized: () => {},
    });
    const send = createSender({
      post: (command) => room.receive(command as Record<string, unknown>),
      getSnap: () => this.snap,
      setSnap: (next) => {
        this.snap = next;
      },
      reload: this.reload,
      showReloaded: () => this.draw(),
      showSaved: () => {},
      showConflict: () => this.draw(),
      showProblem: () => {},
    });
    this.rename = createRenamer({
      write: send,
      showTeam: (team) => {
        this.snap = {
          ...this.snap,
          state: {
            teams: this.snap.state.teams.map((x) => (x.id === team.id ? team : x)),
          },
        };
        this.rows.set(team.id, team.name);
        this.shown.push(team.name);
      },
      storedTeam: async (id) => {
        this.snap = room.snapshot();
        return this.snap.state.teams.find((x) => x.id === id);
      },
      toast: (toast) => this.toasts.push(toast),
      texts: { renamed: () => "renamed", undo: "undo", undone: "undone" },
    });
  }

  /** A live update of the socket, or the answer of a poll. */
  receiveSnapshot(next: Snapshot): void {
    const { snap, changed } = takeNewerSnapshot(this.snap, next);
    this.snap = snap;
    if (changed) this.draw();
  }

  /** The room state as it is when the read starts. It arrives at once or when released. */
  private readState(): Promise<{ status: number; body: Snapshot }> {
    const reply = { status: 200, body: this.room.snapshot() };
    if (!this.holdReads) return Promise.resolve(reply);
    return new Promise((arrive) => this.reads.push(() => arrive(reply)));
  }

  poll(): void {
    this.receiveSnapshot(this.room.snapshot());
  }

  /** The rows show the names of the page state, like a new draw of the step. */
  private draw(): void {
    this.rows = new Map(this.snap.state.teams.map((team) => [team.id, team.name]));
  }
}

export const settle = () => new Promise((resolve) => setTimeout(resolve));

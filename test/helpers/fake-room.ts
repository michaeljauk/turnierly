import { createReload, takeNewerSnapshot } from "../../public/js/adopt-answer.js";
import { createSender } from "../../public/js/command-sender.js";
import { createHelperActions } from "../../public/js/helper-actions.js";
import type { KnownCommands } from "../../public/js/own-entries.js";
import type { QueueEntry, QueueState } from "../../public/js/policy.js";
import { prepareSend, takeAnswer } from "../../public/js/send-step.js";
import { shownResult } from "../../public/js/shown-result.js";
import { createRenamer, type Team } from "../../public/js/team-rename.js";
import { call, json } from "./api";

type Entry = QueueEntry;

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

/**
 * The helper page and a real room with the network between them in the test's hands. A request
 * reaches the room when the test says so; the answer to the page and the live update of the socket
 * travel separately. The page runs the same steps as helper.js: the button actions
 * (helper-actions.js), one request of the queue at a time (send-step.js) and the shown result
 * (shown-result.js). Its storage survives a reload, like localStorage.
 */

export interface ResultMatch {
  id: string;
  number: number;
  groupId: string | null;
  status: string;
  score: { home: number; away: number } | null;
  penalties: { home: number; away: number } | null;
}

export interface ResultSnapshot {
  version: number;
  matches: ResultMatch[];
}

interface ResultReply {
  status: number;
  body: (Record<string, unknown> & { snapshot?: ResultSnapshot }) | null;
}

export class ResultNetwork {
  /** Live updates the socket has not delivered yet. */
  readonly frames: ResultSnapshot[] = [];
  private readonly requests: { body: object; deliver: (reply: ResultReply) => void }[] = [];
  private readonly answers: (() => void)[] = [];

  constructor(readonly token: string) {}

  /** True when no request or answer is on its way. */
  get idle(): boolean {
    return this.requests.length === 0 && this.answers.length === 0;
  }

  /** The request leaves the page; the room has not run it yet. */
  receive(body: object, deliver: (reply: ResultReply) => void): void {
    this.requests.push({ body, deliver });
  }

  /** The room runs the oldest request. Its answer and live update wait for the test. */
  async process(): Promise<void> {
    const request = this.requests.shift();
    if (!request) throw new Error("no request to process");
    const res = await call(`/api/v1/helper/${this.token}/commands`, { body: request.body });
    const reply = { status: res.status, body: await json<ResultReply["body"]>(res) };
    this.answers.push(() => request.deliver(reply));
    this.frames.push(await this.roomState());
  }

  /** The answer of the oldest processed request reaches the page (or a page that is gone). */
  answer(): void {
    this.answers.shift()?.();
  }

  /** Another helper phone on the link enters a command. */
  async other(command: Record<string, unknown>): Promise<void> {
    const res = await call(`/api/v1/helper/${this.token}/commands`, { body: command });
    if (res.status !== 200) throw new Error(`other helper: ${res.status} ${await res.text()}`);
    this.frames.push(await this.roomState());
  }

  async roomState(): Promise<ResultSnapshot> {
    return json<ResultSnapshot>(await call(`/api/v1/helper/${this.token}/state`));
  }
}

export interface PhoneStorage {
  state: QueueState<Entry>;
  known: KnownCommands;
  drafts: Record<string, { home: number; away: number }>;
}

export const emptyStorage = (): PhoneStorage => ({
  state: { queue: [], entries: {}, discarded: {}, notSent: [] },
  known: {},
  drafts: {},
});

export class HelperPage {
  readonly toasts: Toast[] = [];
  readonly actions: ReturnType<typeof createHelperActions>;
  online = true;
  /** False after a reload: answers to this page's requests reach nobody. */
  private alive = true;
  /** One request at a time, as `flush` in helper.js. */
  private inFlight = false;
  private n = 0;

  constructor(
    private readonly network: ResultNetwork,
    readonly storage: PhoneStorage,
    public snap: ResultSnapshot,
  ) {
    this.actions = createHelperActions({
      load: () => storage.state,
      save: (_before, after) => {
        storage.state = after;
      },
      known: () => storage.known,
      drafts: {
        load: () => storage.drafts,
        save: (drafts) => {
          storage.drafts = drafts;
        },
      },
      newClientId: () => `phone-${Date.now().toString(36)}-${++this.n}`,
      changed: () => {},
      toast: (toast) => this.toasts.push(toast),
      ask: () => true,
      texts: {
        entered: () => "entered",
        undone: () => "undone",
        undo: "undo",
        notNewest: "notNewest",
        penaltiesLevel: "penaltiesLevel",
        finishQuestion: () => "finish?",
      },
    });
  }

  /** helper.js `flush`, one step: sends the next entry unless one is on its way. */
  send(): void {
    if (this.inFlight) return;
    const request = prepareSend(this.storage.state, this.online);
    if (!request) return;
    this.storage.state = { ...this.storage.state, queue: request.queue };
    this.inFlight = true;
    this.network.receive(request.body, (reply) => {
      if (!this.alive) return;
      this.inFlight = false;
      const { result, known } = takeAnswer({
        state: this.storage.state,
        known: this.storage.known,
        entry: request.entry,
        command: request.command,
        status: reply.status,
        body: reply.body as Parameters<typeof takeAnswer>[0]["body"],
      });
      this.storage.state = result.state;
      this.storage.known = known;
      const next = reply.body?.snapshot;
      if (result.outcome === "sent" && next) this.receiveSnapshot(next);
    });
  }

  /** A live update or a poll: an older snapshot never replaces a newer one. */
  receiveSnapshot(next: ResultSnapshot): void {
    this.snap = takeNewerSnapshot(this.snap, next).snap;
  }

  match(id: string): ResultMatch {
    const m = this.snap.matches.find((x) => x.id === id);
    if (!m) throw new Error(`no match ${id}`);
    return m;
  }

  /** What the page shows for the match: score, penalties and status. */
  shown(id: string) {
    const m = this.match(id);
    return { ...shownResult(m, this.storage.state.queue), status: m.status };
  }

  /** The page loads again: same storage, a fresh read of the room, no toast. */
  async reload(): Promise<HelperPage> {
    this.alive = false;
    return new HelperPage(this.network, this.storage, await this.network.roomState());
  }
}

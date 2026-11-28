/**
 * One phone on a helper link, with the queue and undo bookkeeping of helper.js. helper.js cannot
 * load in a test (it reads `location` and the DOM), but its decisions are the policy.js functions
 * used here: `queueEntry`, `nextSendable`, `sentCommand`, `requestBody`, `applyAnswer` and
 * `discardEntry`. helper.js only wires them to localStorage and the DOM.
 */
import {
  applyAnswer,
  discardEntry,
  nextSendable,
  type NotSent,
  type QueueState,
  queueEntry,
  requestBody,
  sentCommand,
} from "../../public/js/policy.js";
import { call, json } from "./api";

export type Command = Record<string, unknown> & { type: string; matchId: string };
export type Entry = {
  clientId: string;
  command: Command;
  after: string[];
  target?: string;
  tries?: number;
  stuck?: boolean;
};

interface Answer {
  code?: string;
  changed?: boolean;
  version?: number;
  data?: { duplicate?: boolean; version?: number; undid?: number } | null;
}

export class HelperPhone {
  queue: Entry[] = [];
  /** Versions of this phone's own entries per match, newest last. */
  entries: Record<string, number[]> = {};
  /** Client ids of the entries this phone discarded, per match. */
  discarded: Record<string, string[]> = {};
  /** The "not sent" list of the page (`noteNotSent`), as helper.js stores it. */
  notSent: NotSent[] = [];
  /** Entries that left the queue unsent because they rested on a discarded or refused entry. */
  dropped: Entry[] = [];
  /** Entries the queue lost because the link no longer works. */
  gone: Entry[] = [];
  private n = 0;

  constructor(
    private token: string,
    private name: string,
  ) {}

  private get state(): QueueState<Entry> {
    return {
      queue: this.queue,
      entries: this.entries,
      discarded: this.discarded,
      notSent: this.notSent,
    };
  }

  private set state(next: QueueState<Entry>) {
    this.queue = next.queue;
    this.entries = next.entries;
    this.discarded = next.discarded;
    this.notSent = next.notSent;
  }

  /** helper.js enqueue(): the entry gets `after` from the queue before it and the discards. */
  enqueue(command: Command): Entry {
    this.n += 1;
    const clientId = `${this.name}-entry-${this.n}`;
    const entry = queueEntry<Command>(this.queue, clientId, command, this.discarded) as Entry;
    this.queue.push(entry);
    return entry;
  }

  /** The entry helper.js sends next (`nextSendable`). */
  next(): Entry {
    const entry = this.queue[nextSendable(this.queue)];
    if (!entry) throw new Error("nothing to send");
    return entry;
  }

  /**
   * helper.js flush(), one step: sends the entry `nextSendable` picks. `lose` drops the answer,
   * as a lost network answer does: helper.js then sees status 0 and keeps the entry.
   */
  async sendFirst(lose = false): Promise<Response | undefined> {
    const entry = this.next();
    const command = sentCommand(entry, this.entries);
    const res = await call(`/api/v1/helper/${this.token}/commands`, {
      body: requestBody(entry, command),
    });
    if (lose) {
      this.apply(entry, command, 0, null);
      return undefined;
    }
    const body = await json<Answer>(res.clone()).catch((): Answer => ({}));
    this.apply(entry, command, res.status, body);
    return res;
  }

  /**
   * An answer that the test makes up, for the entry `nextSendable` picks, without a request:
   * server errors, rate limits and a gone link cannot be caused in the room on purpose.
   */
  answer(status: number, body: Answer | null = null) {
    const entry = this.next();
    return this.apply(entry, sentCommand(entry, this.entries), status, body);
  }

  private apply(entry: Entry, command: Command, status: number, body: Answer | null) {
    const result = applyAnswer(this.state, entry, command, status, body);
    this.state = result.state;
    this.dropped = [...this.dropped, ...result.dropped];
    this.gone = [...this.gone, ...result.gone];
    return result;
  }

  /** helper.js discard(): the queued entry at `index` leaves the queue unsent. */
  discard(index: number): Entry {
    const entry = this.queue[index];
    if (!entry) throw new Error(`no entry at ${index}`);
    const result = discardEntry(this.state, entry);
    this.state = result.state;
    this.dropped = [...this.dropped, ...result.dropped];
    return entry;
  }

  /** `discard(0)`. */
  discardFirst(): Entry {
    return this.discard(0);
  }

  lastSent(matchId: string): number | undefined {
    return this.entries[matchId]?.at(-1);
  }
}

/**
 * One phone on a helper link, with the queue and undo bookkeeping of helper.js. helper.js cannot
 * load in a test (it reads `location` and the DOM), but its rules are the policy.js functions
 * used here: `queueEntry`, `outgoing`, `requestBody`, `recordAnswer`, `queueOutcome`,
 * `noteDiscarded` and `abandonUndo`.
 */
import {
  abandonUndo,
  noteDiscarded,
  outgoing,
  queueEntry,
  queueOutcome,
  recordAnswer,
  requestBody,
} from "../../public/js/policy.js";
import { call, json } from "./api";

export type Command = Record<string, unknown> & { type: string; matchId: string };
export type Entry = { clientId: string; command: Command; after: string[] };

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
  /** Entries that left the queue unsent with a discarded or refused undo (`abandonUndo`). */
  dropped: Entry[] = [];
  private n = 0;

  constructor(
    private token: string,
    private name: string,
  ) {}

  /** helper.js enqueue(): the entry gets `after` from the queue before it and the discards. */
  enqueue(command: Command): Entry {
    this.n += 1;
    const clientId = `${this.name}-entry-${this.n}`;
    const entry = queueEntry<Command>(this.queue, clientId, command, this.discarded) as Entry;
    this.queue.push(entry);
    return entry;
  }

  /** Sends the first queued entry. `lose` drops the answer, as a lost network answer does. */
  async sendFirst(lose = false): Promise<Response | undefined> {
    const entry = this.queue[0];
    if (!entry) throw new Error("empty queue");
    const command = outgoing(entry.command, this.entries);
    const res = await call(`/api/v1/helper/${this.token}/commands`, {
      body: requestBody(entry, command),
    });
    if (lose) return undefined; // status 0 in helper.js: the entry stays in the queue
    const body = await json<Answer>(res.clone()).catch((): Answer => ({}));
    if (queueOutcome(res.status, body.code) === "refused" && command.type === "undo") {
      this.abandon(entry);
      return res;
    }
    this.queue.shift();
    if (res.status === 200) this.entries = recordAnswer(this.entries, command, body);
    return res;
  }

  /** helper.js discard(): the first queued entry leaves the queue unsent. */
  discardFirst(): Entry {
    const entry = this.queue[0];
    if (!entry) throw new Error("empty queue");
    this.discarded = noteDiscarded(this.discarded, entry);
    if (entry.command.type === "undo") this.abandon(entry);
    else this.queue.shift();
    return entry;
  }

  /** helper.js abandon(): after a discarded or refused undo. */
  private abandon(entry: Entry) {
    const next = abandonUndo(this.entries, this.queue, entry);
    this.entries = next.entries;
    this.queue = next.queue;
    this.dropped = [...this.dropped, ...next.dropped];
  }

  lastSent(matchId: string): number | undefined {
    return this.entries[matchId]?.at(-1);
  }
}

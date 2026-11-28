/**
 * One phone on a helper link, with the queue and undo bookkeeping of helper.js. helper.js cannot
 * load in a test (it reads `location` and the DOM), but its rules are the policy.js functions
 * used here: `queueEntry`, `outgoing`, `requestBody`, `recordAnswer`, `recordClientId` and
 * `discardEntry`.
 */
import {
  discardEntry,
  outgoing,
  queueEntry,
  recordAnswer,
  recordClientId,
  requestBody,
} from "../../public/js/policy.js";
import { call, json } from "./api";

export type Command = Record<string, unknown> & { type: string; matchId: string };
export type Entry = { clientId: string; command: Command; after: string[] };

interface Answer {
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
  /** Client ids of this phone's own result entries by version. */
  ids: Record<string, string> = {};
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
    this.queue.shift();
    if (res.status === 200) {
      const body = await json<Answer>(res.clone());
      this.entries = recordAnswer(this.entries, command, body);
      this.ids = recordClientId(this.ids, entry.clientId, command, body);
    }
    return res;
  }

  /** helper.js discard(): the first queued entry leaves the queue unsent. */
  discardFirst(): Entry {
    const entry = this.queue.shift();
    if (!entry) throw new Error("empty queue");
    ({ entries: this.entries, discarded: this.discarded } = discardEntry(
      this.entries,
      this.discarded,
      this.ids,
      entry,
    ));
    return entry;
  }

  lastSent(matchId: string): number | undefined {
    return this.entries[matchId]?.at(-1);
  }
}

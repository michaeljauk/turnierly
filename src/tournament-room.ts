import { DurableObject } from "cloudflare:workers";

/** One Durable Object per tournament. The live state will live in its SQLite storage. */
export class TournamentRoom extends DurableObject<Env> {
  ping(): string {
    return "pong";
  }
}

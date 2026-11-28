import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { randomId, randomToken, sha256Hex } from "./auth/crypto";
import type { Issue } from "./core/issues";
import { tournamentStateSchema } from "./core/schema";
import type { TournamentState } from "./core/types";
import { validateTournament } from "./core/validate";
import {
  type Applied,
  applyAdminCommand,
  applyResultCommand,
  applyUndo,
  clientIdSchema,
  type Command,
  CommandError,
  commandSchema,
  type MatchResult,
  RESULT_COMMANDS,
  settingsInputSchema,
  UNDOABLE,
} from "./room/commands";
import { buildAdminSnapshot, buildPublicSnapshot } from "./room/snapshot";
import type { Actor, RoomMeta } from "./room/types";

/** Answer of the room: a status and a ready JSON body, so the Worker only passes it on. */
export interface RoomResponse {
  status: number;
  body: string;
  version?: number;
  /** Public snapshots: the organiser hides the ranking. Pages leave the ranking sections out. */
  hideRanking?: boolean;
}

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, "lowercase letters, digits and hyphens");

export const createInputSchema = z.object({
  tournamentId: z.string().min(1).max(64),
  orgId: z.string().min(1).max(64),
  slug: slugSchema,
  name: z.string().min(1).max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD"),
  venue: z.string().min(1).max(120).optional(),
  settings: settingsInputSchema,
});
export type CreateInput = z.infer<typeof createInputSchema>;

export interface AuditEntry {
  seq: number;
  version: number;
  at: string;
  actor: Actor;
  type: string;
  subject: string | null;
  command: unknown;
  before: unknown;
  after: unknown;
  undoes: number | null;
}

interface Doc {
  version: number;
  meta: RoomMeta;
  state: TournamentState;
  updatedAt: string;
}

/** Commands that write to D1 as well. They run with the room's input closed. */
const EXTERNAL = new Set([
  "setVisibility",
  "rotateHelperLink",
  "revokeHelperLink",
  "updateDetails",
]);

/** How many client ids the room keeps for deduplication, counted in versions. */
const CLIENT_ID_WINDOW = 5000;

/** The client id of a raw command, if it carries a valid one. */
function clientIdOf(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null || !("clientId" in raw)) return undefined;
  const parsed = clientIdSchema.safeParse(raw.clientId);
  return parsed.success ? parsed.data : undefined;
}

interface CommitExtra {
  undoes?: number;
  issues?: Issue[];
  clientId?: string;
}

const json = (status: number, value: unknown, version?: number): RoomResponse => ({
  status,
  body: JSON.stringify(value),
  ...(version === undefined ? {} : { version }),
});

const failure = (
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): RoomResponse => json(status, { ok: false, code, message, ...extra });

/** The lot seed never leaves the room, also not into the audit log. */
const redact = (value: unknown): string | null =>
  value === undefined
    ? null
    : JSON.stringify(value, (key, v: unknown) => (key === "lotSeed" ? "[drawn]" : v));

/**
 * One Durable Object per tournament, the only writer of its state.
 *
 * Storage: one row `doc` holds the whole `TournamentState` as JSON with a monotonic version,
 * and `events` is the append-only audit log (who, when, what, before and after). The core works
 * on whole states and validates whole states, a tournament stays far below the 2 MB row limit,
 * and one row makes every write atomic without mapping the model onto tables.
 *
 * Every write runs without an `await` between reading the state and storing the new one, so
 * the room handles one command at a time. Commands that also write to D1 close the room's
 * input while they wait.
 */
export class TournamentRoom extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private doc: Doc | null;
  private publicBody: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS doc (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      meta TEXT NOT NULL,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      version INTEGER NOT NULL,
      at TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      type TEXT NOT NULL,
      subject TEXT,
      command TEXT NOT NULL,
      before TEXT,
      after TEXT,
      undoes INTEGER
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS events_subject ON events (subject, seq)");
    // Ids of stored commands that a client sent with an id, so a resend runs once.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS client_commands (
      client_id TEXT PRIMARY KEY,
      version INTEGER NOT NULL
    )`);
    // Answered by the runtime without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const row = this.sql
      .exec<{ version: number; meta: string; state: string; updated_at: string }>(
        "SELECT version, meta, state, updated_at FROM doc WHERE id = 1",
      )
      .toArray()[0];
    this.doc = row
      ? {
          version: row.version,
          meta: JSON.parse(row.meta) as RoomMeta,
          state: JSON.parse(row.state) as TournamentState,
          updatedAt: row.updated_at,
        }
      : null;
  }

  ping(): string {
    return "pong";
  }

  /** Creates the tournament: the registry row in D1 and the first version of the state. */
  async create(actor: Actor, raw: unknown): Promise<RoomResponse> {
    if (actor.kind !== "admin") return failure(403, "forbidden", "only organisers create");
    const parsed = createInputSchema.safeParse(raw);
    if (!parsed.success) return failure(400, "badRequest", z.prettifyError(parsed.error));
    const input = parsed.data;
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.doc) return failure(409, "exists", "the tournament exists");
      const state: TournamentState = {
        settings: input.settings,
        teams: [],
        stages: [],
        groups: [],
        matches: [],
        overrides: [],
      };
      try {
        await this.env.DB.prepare(
          `INSERT INTO tournaments (id, org_id, slug, name, starts_on, venue, visibility)
           VALUES (?, ?, ?, ?, ?, ?, 'draft')`,
        )
          .bind(
            input.tournamentId,
            input.orgId,
            input.slug,
            input.name,
            input.date,
            input.venue ?? null,
          )
          .run();
      } catch (error) {
        if (String(error).includes("UNIQUE")) {
          return failure(409, "slugTaken", `the slug ${input.slug} is taken`);
        }
        throw error;
      }
      const now = new Date().toISOString();
      const meta: RoomMeta = {
        tournamentId: input.tournamentId,
        orgId: input.orgId,
        slug: input.slug,
        name: input.name,
        date: input.date,
        venue: input.venue ?? null,
        visibility: "draft",
        createdAt: now,
        helperLinks: [],
      };
      this.sql.exec(
        "INSERT INTO doc (id, version, meta, state, updated_at) VALUES (1, 0, ?, ?, ?)",
        JSON.stringify(meta),
        JSON.stringify(state),
        now,
      );
      this.doc = { version: 0, meta, state, updatedAt: now };
      const applied: Applied = { state, changed: true, after: input };
      return this.commit(actor, "create", input, applied, meta);
    });
  }

  /** Runs one command. Organisers may run every command, helpers only result commands. */
  async command(actor: Actor, raw: unknown): Promise<RoomResponse> {
    if (!this.doc) return failure(404, "notFound", "no such tournament");
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return failure(400, "badRequest", z.prettifyError(parsed.error));
    const cmd = parsed.data;
    if (raw !== null && typeof raw === "object" && "clientId" in raw && !clientIdOf(raw)) {
      return failure(400, "badRequest", "clientId: 8 to 64 letters, digits, - or _");
    }
    const clientId = clientIdOf(raw);
    if (actor.kind === "helper") {
      const link = this.doc.meta.helperLinks.find((l) => l.id === actor.linkId);
      if (!link || link.revokedAt !== null) {
        return failure(403, "linkRevoked", "this helper link no longer works");
      }
      if (!RESULT_COMMANDS.has(cmd.type)) {
        return failure(403, "forbidden", "a helper link only enters results");
      }
    }
    // A resend of a stored command: answer without running it again.
    if (clientId !== undefined && this.knownClientId(clientId)) {
      return this.answer(false, [], { duplicate: true });
    }
    if (EXTERNAL.has(cmd.type)) {
      return this.ctx.blockConcurrencyWhile(() => this.runExternal(actor, cmd, clientId));
    }
    return this.run(actor, cmd, clientId);
  }

  private knownClientId(clientId: string): boolean {
    return (
      this.sql.exec("SELECT 1 FROM client_commands WHERE client_id = ?", clientId).toArray()
        .length > 0
    );
  }

  private versionConflict(cmd: Command): RoomResponse | undefined {
    const doc = this.doc as Doc;
    if ("expectedVersion" in cmd && cmd.expectedVersion !== doc.version) {
      return failure(409, "versionConflict", "the tournament changed in the meantime", {
        version: doc.version,
      });
    }
    return undefined;
  }

  /** Synchronous commands: read, apply, validate and store without an await in between. */
  private run(actor: Actor, cmd: Command, clientId?: string): RoomResponse {
    const doc = this.doc as Doc;
    const conflict = this.versionConflict(cmd);
    if (conflict) return conflict;
    try {
      let applied: Applied;
      let undoes: number | undefined;
      let state = doc.state;
      switch (cmd.type) {
        case "drawLots": {
          if (state.settings.lotSeed !== undefined) {
            return failure(409, "alreadyDrawn", "lots are drawn once");
          }
          // The seed must not be known before the draw, so it comes from a cryptographic source.
          const bytes = crypto.getRandomValues(new Uint8Array(16));
          const lotSeed = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
          state = { ...state, settings: { ...state.settings, lotSeed } };
          applied = {
            state,
            changed: true,
            before: { lotsDrawn: false },
            after: { lotsDrawn: true },
          };
          break;
        }
        case "undo": {
          const target = this.undoTarget(cmd.matchId);
          applied = applyUndo(state, cmd.matchId, target);
          undoes = target?.seq;
          break;
        }
        case "startMatch":
        case "goal":
        case "setScore":
        case "setPenalties":
        case "finishMatch":
          applied = applyResultCommand(state, cmd);
          break;
        case "setVisibility":
        case "rotateHelperLink":
        case "revokeHelperLink":
        case "updateDetails":
          throw new Error("external commands run in runExternal");
        default:
          applied = applyAdminCommand(state, cmd);
      }
      if (!applied.changed) return this.answer(false, [], applied.data);
      const issues = validateTournament(applied.state);
      const errors = issues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        return failure(422, "invalidState", "the change would make the tournament inconsistent", {
          issues: errors,
        });
      }
      const shape = tournamentStateSchema.safeParse(applied.state);
      if (!shape.success) {
        return failure(422, "invalidState", z.prettifyError(shape.error));
      }
      return this.commit(actor, cmd.type, cmd, applied, doc.meta, {
        ...(undoes === undefined ? {} : { undoes }),
        issues,
        ...(clientId === undefined ? {} : { clientId }),
      });
    } catch (error) {
      if (error instanceof CommandError) return failure(error.status, error.code, error.message);
      throw error;
    }
  }

  /** Commands that also write D1. The caller closed the room's input, so nothing interleaves. */
  private async runExternal(actor: Actor, cmd: Command, clientId?: string): Promise<RoomResponse> {
    const doc = this.doc as Doc;
    const conflict = this.versionConflict(cmd);
    if (conflict) return conflict;
    const extra: CommitExtra = clientId === undefined ? {} : { clientId };
    const meta = doc.meta;
    const now = new Date().toISOString();
    const by = actor.kind === "admin" ? actor.userId : actor.linkId;
    switch (cmd.type) {
      case "setVisibility": {
        await this.env.DB.prepare("UPDATE tournaments SET visibility = ? WHERE id = ?")
          .bind(cmd.visibility, meta.tournamentId)
          .run();
        const next = { ...meta, visibility: cmd.visibility };
        return this.commit(
          actor,
          cmd.type,
          cmd,
          {
            state: doc.state,
            changed: true,
            before: { visibility: meta.visibility },
            after: { visibility: cmd.visibility },
          },
          next,
          extra,
        );
      }
      case "rotateHelperLink": {
        if (cmd.replaces !== undefined) {
          const old = meta.helperLinks.find((l) => l.id === cmd.replaces);
          if (!old) return failure(404, "unknownLink", `no helper link ${cmd.replaces}`);
        }
        const token = randomToken();
        const linkId = randomId();
        const statements = [
          this.env.DB.prepare(
            `INSERT INTO helper_links (id, tournament_id, label, token_hash, created_by)
             VALUES (?, ?, ?, ?, ?)`,
          ).bind(linkId, meta.tournamentId, cmd.label, await sha256Hex(token), by),
        ];
        if (cmd.replaces !== undefined) {
          statements.push(
            this.env.DB.prepare(
              `UPDATE helper_links SET revoked_at = ?
               WHERE id = ? AND tournament_id = ? AND revoked_at IS NULL`,
            ).bind(now, cmd.replaces, meta.tournamentId),
          );
        }
        await this.env.DB.batch(statements);
        const link = { id: linkId, label: cmd.label, createdAt: now, revokedAt: null };
        const next: RoomMeta = {
          ...meta,
          helperLinks: [
            ...meta.helperLinks.map((l) =>
              l.id === cmd.replaces && l.revokedAt === null ? { ...l, revokedAt: now } : l,
            ),
            link,
          ],
        };
        // The token is shown once and never stored in clear, also not in the audit log.
        return this.commit(
          actor,
          cmd.type,
          cmd,
          {
            state: doc.state,
            changed: true,
            subject: linkId,
            after: { link, revoked: cmd.replaces ?? null },
            data: { linkId, token },
          },
          next,
          extra,
        );
      }
      case "updateDetails": {
        await this.env.DB.prepare(
          "UPDATE tournaments SET name = ?, starts_on = ?, venue = ? WHERE id = ?",
        )
          .bind(cmd.name, cmd.date, cmd.venue, meta.tournamentId)
          .run();
        const details = (m: RoomMeta) => ({
          name: m.name,
          date: m.date,
          venue: m.venue,
          sponsor: m.sponsor ?? null,
          hideRanking: m.hideRanking ?? false,
        });
        const next: RoomMeta = {
          ...meta,
          name: cmd.name,
          date: cmd.date,
          venue: cmd.venue,
          sponsor: cmd.sponsor,
          hideRanking: cmd.hideRanking,
        };
        return this.commit(
          actor,
          cmd.type,
          cmd,
          { state: doc.state, changed: true, before: details(meta), after: details(next) },
          next,
          extra,
        );
      }
      case "revokeHelperLink": {
        const old = meta.helperLinks.find((l) => l.id === cmd.linkId);
        if (!old) return failure(404, "unknownLink", `no helper link ${cmd.linkId}`);
        if (old.revokedAt !== null) return this.answer(false, []);
        await this.env.DB.prepare(
          "UPDATE helper_links SET revoked_at = ? WHERE id = ? AND tournament_id = ?",
        )
          .bind(now, cmd.linkId, meta.tournamentId)
          .run();
        const next: RoomMeta = {
          ...meta,
          helperLinks: meta.helperLinks.map((l) =>
            l.id === cmd.linkId ? { ...l, revokedAt: now } : l,
          ),
        };
        return this.commit(
          actor,
          cmd.type,
          cmd,
          { state: doc.state, changed: true, subject: cmd.linkId, after: { revokedAt: now } },
          next,
          extra,
        );
      }
      default:
        throw new Error(`not an external command: ${cmd.type}`);
    }
  }

  /** The newest result event of a match that no undo reverted yet. */
  private undoTarget(
    matchId: string,
  ): { seq: number; before: MatchResult; after: MatchResult } | undefined {
    const types = [...UNDOABLE];
    const row = this.sql
      .exec<{ seq: number; before: string; after: string }>(
        `SELECT seq, before, after FROM events
         WHERE subject = ? AND type IN (${types.map(() => "?").join(", ")})
           AND seq NOT IN (SELECT undoes FROM events WHERE undoes IS NOT NULL)
         ORDER BY seq DESC LIMIT 1`,
        matchId,
        ...types,
      )
      .toArray()[0];
    if (!row) return undefined;
    return {
      seq: row.seq,
      before: JSON.parse(row.before) as MatchResult,
      after: JSON.parse(row.after) as MatchResult,
    };
  }

  /** Stores the new state and its audit entry in one transaction, then broadcasts. */
  private commit(
    actor: Actor,
    type: string,
    cmd: unknown,
    applied: Applied,
    meta: RoomMeta,
    extra: CommitExtra = {},
  ): RoomResponse {
    const { undoes, clientId } = extra;
    const issues = extra.issues ?? validateTournament(applied.state);
    const doc = this.doc as Doc;
    const version = doc.version + 1;
    const at = new Date().toISOString();
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "UPDATE doc SET version = ?, meta = ?, state = ?, updated_at = ? WHERE id = 1",
        version,
        JSON.stringify(meta),
        JSON.stringify(applied.state),
        at,
      );
      this.sql.exec(
        `INSERT INTO events
           (version, at, actor_kind, actor_id, type, subject, command, before, after, undoes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        version,
        at,
        actor.kind,
        actor.kind === "admin" ? actor.userId : actor.linkId,
        type,
        applied.subject ?? null,
        redact(cmd) ?? "null",
        redact(applied.before),
        redact(applied.after),
        undoes ?? null,
      );
      if (clientId !== undefined) {
        this.sql.exec(
          "INSERT INTO client_commands (client_id, version) VALUES (?, ?)",
          clientId,
          version,
        );
        this.sql.exec("DELETE FROM client_commands WHERE version < ?", version - CLIENT_ID_WINDOW);
      }
    });
    this.doc = { version, meta, state: applied.state, updatedAt: at };
    this.publicBody = null;
    this.broadcast();
    return this.answer(
      true,
      issues.filter((i) => i.severity === "warning"),
      applied.data,
    );
  }

  private answer(
    changed: boolean,
    warnings: Issue[],
    data?: Record<string, unknown>,
  ): RoomResponse {
    const doc = this.doc as Doc;
    return {
      status: 200,
      body: `{"ok":true,"changed":${changed},"version":${doc.version},"warnings":${JSON.stringify(
        warnings,
      )},"data":${JSON.stringify(data ?? null)},"snapshot":${this.publicSnapshotBody()}}`,
      version: doc.version,
    };
  }

  /** The cached public snapshot as JSON. Recomputed after a write or a restart. */
  private publicSnapshotBody(): string {
    const doc = this.doc as Doc;
    this.publicBody ??= JSON.stringify(
      buildPublicSnapshot(doc.meta, doc.state, doc.version, doc.updatedAt),
    );
    return this.publicBody;
  }

  private adminSnapshotBody(): string {
    const doc = this.doc as Doc;
    return JSON.stringify(buildAdminSnapshot(doc.meta, doc.state, doc.version, doc.updatedAt));
  }

  /**
   * Public snapshot. With `knownVersion` equal to the current version the body is left out, so
   * the Worker can answer 304 without moving the snapshot.
   */
  publicSnapshot(knownVersion?: number): RoomResponse {
    if (!this.doc) return failure(404, "notFound", "no such tournament");
    if (knownVersion === this.doc.version) {
      return { status: 304, body: "", version: this.doc.version };
    }
    return {
      status: 200,
      body: this.publicSnapshotBody(),
      version: this.doc.version,
      hideRanking: this.doc.meta.hideRanking ?? false,
    };
  }

  adminSnapshot(): RoomResponse {
    if (!this.doc) return failure(404, "notFound", "no such tournament");
    return { status: 200, body: this.adminSnapshotBody(), version: this.doc.version };
  }

  /** Registry facts for the Worker: org, slug, visibility, helper links. */
  meta(): RoomMeta | null {
    return this.doc?.meta ?? null;
  }

  /** Audit entries, newest first, as `{ "entries": AuditEntry[] }`. */
  audit(options: { limit?: number; before?: number } = {}): RoomResponse {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const rows = this.sql
      .exec<{
        seq: number;
        version: number;
        at: string;
        actor_kind: "admin" | "helper";
        actor_id: string;
        type: string;
        subject: string | null;
        command: string;
        before: string | null;
        after: string | null;
        undoes: number | null;
      }>(
        "SELECT * FROM events WHERE seq < ? ORDER BY seq DESC LIMIT ?",
        options.before ?? Number.MAX_SAFE_INTEGER,
        limit,
      )
      .toArray();
    const entries: AuditEntry[] = rows.map((r) => ({
      seq: r.seq,
      version: r.version,
      at: r.at,
      actor:
        r.actor_kind === "admin"
          ? { kind: "admin", userId: r.actor_id }
          : { kind: "helper", linkId: r.actor_id },
      type: r.type,
      subject: r.subject,
      command: JSON.parse(r.command) as unknown,
      before: r.before === null ? null : (JSON.parse(r.before) as unknown),
      after: r.after === null ? null : (JSON.parse(r.after) as unknown),
      undoes: r.undoes,
    }));
    return json(200, { entries });
  }

  /**
   * WebSocket upgrade. The Worker authorizes the viewer and sets the role header itself; the
   * room cannot be reached from outside. Viewers send nothing but pings.
   */
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") return new Response("not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected a websocket upgrade", { status: 426 });
    }
    if (!this.doc) return new Response("not found", { status: 404 });
    const role = request.headers.get("x-turnierly-role") === "admin" ? "admin" : "public";
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [role]);
    server.send(this.message(role));
    return new Response(null, { status: 101, webSocket: client });
  }

  private message(role: "admin" | "public"): string {
    const doc = this.doc as Doc;
    const snapshot = role === "admin" ? this.adminSnapshotBody() : this.publicSnapshotBody();
    return `{"type":"snapshot","version":${doc.version},"snapshot":${snapshot}}`;
  }

  /** Sends the new snapshot to every viewer. Admin viewers get the admin snapshot. */
  private broadcast(): void {
    const publicSockets = this.ctx.getWebSockets("public");
    const adminSockets = this.ctx.getWebSockets("admin");
    if (publicSockets.length > 0) {
      const message = this.message("public");
      for (const ws of publicSockets) this.send(ws, message);
    }
    if (adminSockets.length > 0) {
      const message = this.message("admin");
      for (const ws of adminSockets) this.send(ws, message);
    }
  }

  private send(ws: WebSocket, message: string): void {
    try {
      ws.send(message);
    } catch {
      // A closing socket cannot receive; it leaves the list on its own.
    }
  }

  override webSocketMessage(): void {
    // Viewers send nothing. "ping" is answered by the auto response without waking the room.
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    // Codes like 1005 and 1006 describe a close but may not be sent.
    const reserved = [1004, 1005, 1006, 1015];
    try {
      ws.close(code < 1000 || code >= 5000 || reserved.includes(code) ? 1000 : code, "closing");
    } catch {
      // Already closed.
    }
  }
}

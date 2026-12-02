import { randomToken, signPayload, verifyPayload } from "./crypto";

/**
 * Organiser sessions. The cookie carries a signed session id; the row in D1 decides whether it
 * is still valid, so logging out or removing a user ends the session at once.
 */
export const SESSION_COOKIE = "__Host-turnierwand_session";
/** Twelve hours: one tournament day. */
export const SESSION_TTL_SECONDS = 60 * 60 * 12;

export type Role = "admin" | "organiser";

export interface SessionUser {
  sessionId: string;
  userId: string;
  orgId: string;
  role: Role;
  displayName: string;
  /** Unix seconds. Organiser sockets close at this time at the latest. */
  expiresAt: number;
  /**
   * Unix seconds of the last real authentication behind this session: a passkey with user
   * verification, or an OIDC sign-in whose token proved a fresh `auth_time`. Null when the
   * session came from a silent provider sign-in without that proof.
   */
  authAt: number | null;
}

/** A sign-in counts as recent for this long: linking an account or adding a passkey needs one. */
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

/**
 * True if the session's last real authentication is at most RECENT_SIGN_IN_MS old. The age of
 * the session row does not count: a silent sign-in through a provider session that is days old
 * creates a new row without a new authentication.
 */
export function recentSignIn(user: SessionUser, now = Date.now()): boolean {
  if (user.authAt === null || !Number.isFinite(user.authAt)) return false;
  const age = now - user.authAt * 1000;
  return age >= -60_000 && age <= RECENT_SIGN_IN_MS;
}

interface SessionPayload {
  sid: string;
  exp: number;
}

export class ConfigError extends Error {}

/** The signing key. A short or missing secret is a configuration error, never a fallback. */
export function sessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new ConfigError("SESSION_SECRET must be set to at least 32 characters");
  }
  return secret;
}

/** Rows one prune removes at most, so a request does bounded work. */
const PRUNE_LIMIT = 100;

/**
 * Inserts a session row and returns the signed cookie value. Prunes expired sessions. `authAt`
 * is the time of the real authentication behind it (see `SessionUser.authAt`); null unless the
 * caller proved one.
 */
export async function createSession(
  env: Env,
  userId: string,
  authAt: number | null,
  now = Date.now(),
): Promise<{ id: string; cookie: string; exp: number }> {
  const id = randomToken();
  const seconds = Math.floor(now / 1000);
  const exp = seconds + SESSION_TTL_SECONDS;
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM sessions WHERE id IN
         (SELECT id FROM sessions WHERE expires_at <= ? LIMIT ${PRUNE_LIMIT})`,
    ).bind(seconds),
    env.DB.prepare(
      `DELETE FROM session_sockets WHERE rowid IN
         (SELECT rowid FROM session_sockets WHERE expires_at <= ? LIMIT ${PRUNE_LIMIT})`,
    ).bind(seconds),
    env.DB.prepare(
      "INSERT INTO sessions (id, user_id, expires_at, auth_at) VALUES (?, ?, ?, ?)",
    ).bind(id, userId, exp, authAt),
  ]);
  return { id, cookie: await signPayload({ sid: id, exp }, sessionSecret(env)), exp };
}

/** The signed-in user, or null for a missing, tampered, expired or revoked session. */
export async function readSession(
  env: Env,
  cookie: string | undefined,
  now = Date.now(),
): Promise<SessionUser | null> {
  const payload = await verifyPayload<SessionPayload>(cookie, sessionSecret(env), now);
  if (!payload || typeof payload.sid !== "string") return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at, s.auth_at, u.id AS user_id, u.org_id, u.role,
       u.display_name
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ?`,
  )
    .bind(payload.sid, Math.floor(now / 1000))
    .first<{
      session_id: string;
      expires_at: number;
      auth_at: number | null;
      user_id: string;
      org_id: string;
      role: Role;
      display_name: string;
    }>();
  if (!row) return null;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    orgId: row.org_id,
    role: row.role,
    displayName: row.display_name,
    expiresAt: row.expires_at,
    authAt: row.auth_at,
  };
}

/** Rooms that close a session's sockets per logout at most (Free plan: 50 subrequests). */
const SOCKET_ROOMS_LIMIT = 40;

/**
 * Ends a session: revokes the row and closes the organiser sockets it opened in every room.
 * The rooms come from `session_sockets`, which the socket upgrade fills.
 */
export async function revokeSession(env: Env, sessionId: string): Promise<void> {
  const [, rooms] = await env.DB.batch<{ tournament_id: string }>([
    env.DB.prepare(
      "UPDATE sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
    ).bind(sessionId),
    env.DB.prepare(
      `DELETE FROM session_sockets WHERE session_id = ?
       RETURNING tournament_id`,
    ).bind(sessionId),
  ]);
  const ids = (rooms?.results ?? []).map((r) => r.tournament_id).slice(0, SOCKET_ROOMS_LIMIT);
  await Promise.all(
    ids.map((tournamentId) =>
      env.TOURNAMENT.get(env.TOURNAMENT.idFromName(tournamentId)).closeSessionSockets(sessionId),
    ),
  );
}

/** Records that a session opened an organiser socket in a tournament's room. */
export async function recordSessionSocket(
  env: Env,
  user: SessionUser,
  tournamentId: string,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO session_sockets (session_id, tournament_id, expires_at) VALUES (?, ?, ?)
     ON CONFLICT (session_id, tournament_id) DO NOTHING`,
  )
    .bind(user.sessionId, tournamentId, user.expiresAt)
    .run();
}
